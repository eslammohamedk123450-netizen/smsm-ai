/**
 * The HTTP surface of the Telegram channel.
 *
 *   POST /                a Telegram update (the webhook)
 *   GET  /health          is the channel configured, nothing secret
 *   GET  /link?t=…        the one-time linking page
 *   GET  /link/callback   where Google sign-in lands
 *   POST /link/complete   the page hands back a session; the link is written
 *
 * The webhook always answers 200 immediately and does the work in the
 * background: Telegram retries anything it does not see answered, and a slow
 * agent answer must not turn into a duplicate answer.
 */

import { type AgentAnswer, type AgentFailureCode, askAgentStream, type AgentMedia } from "./agent.ts";
import {
  bootStatus,
  type ChannelConfig,
  TELEGRAM_MAX_INBOUND_FILE_BYTES,
  TELEGRAM_MAX_MESSAGE_CHARS,
} from "./config.ts";
import { copy } from "./copy.ts";
import { renderLinkPage } from "./linking.ts";
import type { SessionProvider } from "./session.ts";
import { hearVoice } from "./voice_in.ts";
import { readVoiceModeCommand, readVoiceModeIntent } from "./voice_mode.ts";
import { stripVoiceMarker } from "../_shared/voice_marker.ts";
import { NO_TOOL_WORDS } from "../_shared/tool_need.ts";
import { OWNED_SENTENCES, PRESSURE_ANSWER } from "../_shared/turn_failure.ts";
import { PLAIN_FAILURE, stripControlBlocks } from "../_shared/plumbing.ts";
import { finalizeReply } from "../ai-router/reply_finalize.ts";
import { stripMarkdownEmphasis } from "../_shared/text_hygiene.ts";
import { pdfMessageFor, readPdfText, PDF_TEXT_LIMIT } from "../_shared/pdf_text.ts";
// The pdfjs extractor first: a real PDF from a modern generator embeds subset fonts, and the simple
// text-operator reader turns those into mojibake - measured on a 21-page LibreOffice PDF on 15 Dec,
// where readPdfText produced 17k characters of garbage and this one produced the document. The old
// reader stays as the fallback, because it is the one that needs no dependency at all.
import { BOOK_TEXT_LIMIT, extractPdfDocument } from "../_shared/media_content.ts";
// A document is kept, not pasted. The envelope is the one place the file's text travels, and the router
// takes it out before the model is called: it stores the parts and sends her a reference plus, when
// this turn asks something, the one part that answers. 12,000 characters is the envelope's ceiling,
// under the router's 16,000 per message, and twice what the old inline carried.
import { documentEnvelope, documentRest, newestDocumentForConversation, storeDocument } from "../_shared/document_store.ts";
import { speakAnswer, wantsVoice } from "./voice_out.ts";
import { sha256Hex } from "./store.ts";
import type {
  ChatMessageRow,
  ConnectorApprovalRow,
  LinkRecord,
  PromptMode,
  TelegramStore,
} from "./store.ts";
import type { FetchLike, TelegramClient } from "./telegram_api.ts";
import { createDeviceApprovals } from "./device-approval.ts";
import { createCodeLinking, normalizeLinkCode } from "./code_link.ts";
import { createMailApprovals, parseMailCallback } from "./mail-approval.ts";
import {
  CONNECTOR_APPROVAL_TTL_MS,
  CONNECTOR_DENIED_WORDS,
  CONNECTOR_DONE_WORDS,
  CONNECTOR_NOT_RUN_WORDS,
  CONNECTOR_STALE_WORDS,
  CONNECTOR_UNKNOWN_WORDS,
  connectorApprovalButtons,
  connectorApprovalCard,
  parseConnectorCallback,
  readTypedConnectorDecision,
} from "./connector-approval.ts";
import { sendApprovedDraft } from "../_shared/mail_approval_send.ts";
import { runApprovedConnectorWrite, type ApprovedConnectorOutcome } from "../_shared/approved_connector_write.ts";
import { prepareApprovedPayload } from "../_shared/approved_payload_arguments.ts";
import { runComposioApprovedWriteTask, type ComposioToolkitKey } from "../_shared/composio.ts";

/**
 * What one answered turn gives back: the words for the chat, and the router's own verdict on the
 * write the turn carried (null when it was not a connector turn or it did not say).
 */
type AnswerOutcome = { text: string; connectorStatus: string | null } | null;
import {
  fileRefs,
  REF_SCHEME,
  stripAllFileRefs,
  stripFileRef,
} from "./files.ts";
import { splitMessage } from "./split.ts";
import { type ParsedUpdate, parseUpdate } from "./updates.ts";

export interface HandlerDeps {
  config: ChannelConfig;
  store: TelegramStore;
  telegram: TelegramClient;
  session: SessionProvider;
  fetchImpl?: FetchLike;
  now?: () => number;
  logger?: (line: string) => void;
  /** Runs a task after the response is sent. Edge functions use waitUntil. */
  background?: (task: Promise<void>) => void;
  /**
   * How long a turn must already have taken before the reflex reaction is placed.
   *
   * The reflex means "I heard you and I am working on it", so a turn that answers in under a second
   * must not flicker a reaction he cannot read. 600ms by default; a test sets it to 0 to watch the
   * placement, or to a large number to prove a fast turn stays silent.
   */
  reflexDelayMs?: number;
  /**
   * Runs a write the person approved on a card, and nothing else.
   *
   * Injected so a test can prove the press reaches this with the card's own row and never re-enters
   * the model. The default is the shared executor: window, payload, validity, claim, write - in that
   * order, with the single-use claim consumed before anything is sent.
   */
  connectorWrite?: (input: { row: ConnectorApprovalRow; userId: string }) => Promise<ApprovedConnectorOutcome>;
}

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8" };
const HTML_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
};
const MAX_HISTORY_MESSAGES = 19;
const MAX_EXTRACTED_CHARS = 12_000;
const TYPING_INTERVAL_MS = 4500;
const SEEN_UPDATES_LIMIT = 500;
/**
 * How the answer is painted while it is being written.
 *
 * The first message goes out as soon as there is enough of a sentence to read, or shortly
 * after the first piece lands if the answer turns out to be short. After that the same
 * message is rewritten, no more than once every PAINT_INTERVAL_MS and only when a useful
 * amount of new text has arrived: Telegram counts edits against the same per-chat limit as
 * sends, and an edit per token would be throttled into a stall.
 */
const FIRST_PAINT_CHARS = 24;
const FIRST_PAINT_WAIT_MS = 700;
const PAINT_INTERVAL_MS = 1300;
const PAINT_MIN_GROWTH = 24;

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "csv",
  "tsv",
  "json",
  "log",
  "yml",
  "yaml",
  "html",
  "htm",
  "css",
  "js",
  "mjs",
  "ts",
  "tsx",
  "py",
  "sql",
  "xml",
  "ini",
  "env",
  "sh",
]);

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

/** Constant-time comparison for the webhook secret Telegram echoes back. */
export function secretsMatch(
  expected: string,
  received: string | null,
): boolean {
  if (!received) return false;
  const encoder = new TextEncoder();
  const a = encoder.encode(expected);
  const b = encoder.encode(received);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) diff |= a[index] ^ b[index];
  return diff === 0;
}

export function isTextLikeFile(
  mimeType: string | null,
  fileName: string | null,
): boolean {
  if (mimeType && /^text\//i.test(mimeType)) return true;
  if (mimeType && /(json|xml|csv|yaml|x-sh|javascript)/i.test(mimeType)) {
    return true;
  }
  const extension = (fileName ?? "").split(".").pop()?.toLowerCase() ?? "";
  return TEXT_EXTENSIONS.has(extension);
}

/** Whether the attachment is a PDF, by type or by extension - Telegram is not always sure of the type. */
export function isPdfFile(mimeType: string | null, fileName: string | null): boolean {
  if (mimeType && /^application\/pdf\b/i.test(mimeType)) return true;
  return (fileName ?? "").split(".").pop()?.toLowerCase() === "pdf";
}

export function conversationTitle(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return `تليجرام · ${clean.slice(0, 48)}`;
}

/**
 * Supabase hands the function the original URL, so the path arrives as
 * /functions/v1/telegram-webhook/link. Everything before the function name is
 * routing the platform already did.
 */
export function routePath(pathname: string): string {
  const marker = "/telegram-webhook";
  const index = pathname.indexOf(marker);
  const rest = index >= 0 ? pathname.slice(index + marker.length) : pathname;
  return rest.replace(/\/+$/, "") || "/";
}

export function createHandler(
  deps: HandlerDeps,
): (request: Request) => Promise<Response> {
  const { config, store, session } = deps;
  // Every message the handler sends goes through this, so a failure can tell "nothing has been said
  // yet" from "he already has his answer" without threading a flag through nine functions. It wraps
  // whatever client was handed in, which is also what makes it testable with a fake.
  const spokeFor = new Map<number, boolean>();
  /** What the reflex says while a turn is being worked on. One emoji, no words. */
const WORKING_REACTION = "👀";
const SENDING = new Set(["sendText", "editText", "sendDocument", "sendVoice", "sendPhoto"]);
  const telegram = new Proxy(deps.telegram, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== "function" || !SENDING.has(String(prop))) {
        return typeof value === "function" ? value.bind(target) : value;
      }
      return (...args: unknown[]) => {
        const chatId = Number(args[0]);
        if (Number.isFinite(chatId)) spokeFor.set(chatId, true);
        return (value as (...rest: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  const fetchImpl: FetchLike = deps.fetchImpl ??
    ((input, init) => fetch(input, init));
  const now = deps.now ?? (() => Date.now());
  const log = deps.logger ?? ((line: string) => console.log(line));

  // The device approvals (ربط الكمبيوتر): a pressed button or a typed «موافق» lands here.
  // It reads and writes device_bridge_* with the service role, keyed to the account the
  // Telegram user is linked to.
  // Linking by code: the site mints it, he types it, the account is linked here.
  const codeLinking = createCodeLinking({
    url: config.supabaseUrl,
    serviceRoleKey: config.serviceRoleKey,
    fetchImpl,
    now: () => now(),
  });

  const deviceApprovals = createDeviceApprovals({
    url: config.supabaseUrl,
    serviceRoleKey: config.serviceRoleKey,
    fetchImpl,
    now: () => new Date(now()),
  });

  // The mail approvals: a pressed button on a message card lands here, and this is the only place a
  // message leaves the product. The claim is single-use in Postgres, and the send is the draft the
  // card showed, never text assembled at tap time.
  const mailApprovals = createMailApprovals({
    url: config.supabaseUrl,
    serviceRoleKey: config.serviceRoleKey,
    fetchImpl,
    now: () => new Date(now()),
    sendDraft: async (draftId: string, userId: string) => {
      const response = await fetchImpl(`${config.supabaseUrl.replace(/\/+$/, "")}/rest/v1/rpc/suly_service_get_composio_api_key`, {
        method: "POST",
        headers: { apikey: config.serviceRoleKey, Authorization: `Bearer ${config.serviceRoleKey}`, "Content-Type": "application/json" },
        body: "{}",
      });
      const apiKey = response.ok ? String(await response.json() ?? "") : "";
      if (!apiKey) return { ok: false as const, reason: "composio_not_configured" };
      return await sendApprovedDraft(apiKey, userId, draftId);
    },
  });
  /**
   * The default way a pressed card runs: the shared executor, with the claim going through the same
   * service-role RPC the router used, the validity check against the tool the card named, and the
   * composio write last. Nothing here reads the message text - the row carries what the card showed.
   */
  const connectorWrite = deps.connectorWrite ??
    (async ({ row, userId }: { row: ConnectorApprovalRow; userId: string }): Promise<ApprovedConnectorOutcome> => {
      const toolkit = row.tool.split(".")[0] as ComposioToolkitKey;
      return await runApprovedConnectorWrite({
        row: {
          requestId: row.requestId,
          originalText: row.originalText,
          payload: row.payload,
          objectRef: row.objectRef,
          createdAt: row.createdAt,
        },
        userId,
        now,
        ttlMs: CONNECTOR_APPROVAL_TTL_MS,
        claim: async (requestId: string, claimUserId: string) => {
          const { data, error } = await vaultRpc("suly_consume_connector_approval", {
            p_request_id: requestId,
            p_user_id: claimUserId,
          });
          return !error && data === true;
        },
        validate: (payload) => {
          const prepared = prepareApprovedPayload(row.tool, payload);
          return prepared.ok ? { ok: true as const } : { ok: false as const, reason: prepared.reason };
        },
        execute: async (payload) => {
          const keyResponse = await fetchImpl(
            `${config.supabaseUrl.replace(/\/+$/, "")}/rest/v1/rpc/suly_service_get_composio_api_key`,
            {
              method: "POST",
              headers: {
                apikey: config.serviceRoleKey,
                Authorization: `Bearer ${config.serviceRoleKey}`,
                "Content-Type": "application/json",
              },
              body: "{}",
            },
          );
          const apiKey = keyResponse.ok ? String((await keyResponse.json()) ?? "") : "";
          if (!apiKey) throw new Error("composio_not_configured");
          return await runComposioApprovedWriteTask(apiKey, userId, toolkit, row.tool, payload);
        },
      });
    });

  const background = deps.background ?? ((task: Promise<void>) => {
    task.catch((error) =>
      log(`telegram: background task failed: ${(error as Error).message}`)
    );
  });

  const seenUpdates = new Set<number>();
  const chatQueues = new Map<number, Promise<void>>();
  const status = bootStatus(config);

  // The page lives on our own domain. Supabase's gateway serves every function route as
  // text/plain with a sandbox CSP, so a page served from /functions/v1 renders as HTML source
  // with no working button. The function keeps the data endpoints; the page is the site's.
  const linkUrl = (secret: string): string =>
    `https://solina.suly.cloud/link/?t=${encodeURIComponent(secret)}`;

  function rememberUpdate(updateId: number): boolean {
    if (seenUpdates.has(updateId)) return false;
    seenUpdates.add(updateId);
    if (seenUpdates.size > SEEN_UPDATES_LIMIT) {
      const oldest = seenUpdates.values().next().value;
      if (typeof oldest === "number") seenUpdates.delete(oldest);
    }
    return true;
  }

  /** One conversation at a time per chat: answers stay in the order they were asked. */
  function enqueue(chatId: number, task: () => Promise<void>): Promise<void> {
    const previous = chatQueues.get(chatId) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(task).catch((error) => {
      log(`telegram: chat ${chatId} task failed: ${(error as Error).message}`);
    });
    chatQueues.set(chatId, next);
    void next.finally(() => {
      if (chatQueues.get(chatId) === next) chatQueues.delete(chatId);
    });
    return next;
  }

  async function withTyping<T>(
    chatId: number,
    work: () => Promise<T>,
  ): Promise<T> {
    await telegram.sendChatAction(chatId);
    const timer = setInterval(() => {
      void telegram.sendChatAction(chatId);
    }, TYPING_INTERVAL_MS);
    try {
      return await work();
    } finally {
      clearInterval(timer);
    }
  }

  /**
   * The mode, read once per message.
   *
   * A failed read is "off". The mode adds a recording to an answer; a database hiccup must never be
   * the reason he gets no answer at all. The failure is logged so it does not disappear.
   */
  async function voiceModeOn(chatId: number): Promise<boolean> {
    try {
      return await store.getVoiceMode(chatId);
    } catch (error) {
      log(
        `telegram: voice mode could not be read for chat ${chatId}: ${
          (error as Error).message
        }`,
      );
      return false;
    }
  }

  /** Writes the mode. False means the switch did not happen, and the chat is told so. */
  async function switchVoiceMode(
    chatId: number,
    telegramUserId: number,
    enabled: boolean,
  ): Promise<boolean> {
    try {
      await store.setVoiceMode(chatId, telegramUserId, enabled);
      return true;
    } catch (error) {
      log(
        `telegram: voice mode could not be written for chat ${chatId}: ${
          (error as Error).message
        }`,
      );
      return false;
    }
  }

  async function issueLink(
    chatId: number,
    telegramUserId: number,
  ): Promise<void> {
    const since = new Date(now() - config.linkRequestWindowMinutes * 60_000)
      .toISOString();
    const recent = await store.countLinkRequestsSince(telegramUserId, since);
    if (recent >= config.maxLinkRequestsPerWindow) {
      await telegram.sendText(
        chatId,
        copy.linkRateLimited(config.linkRequestWindowMinutes),
      );
      return;
    }
    const request = await store.issueLinkRequest(
      telegramUserId,
      chatId,
      config.linkRequestTtlMinutes,
    );
    const url = linkUrl(request.secret);
    await telegram.sendText(
      chatId,
      copy.linkIssued(url, config.linkRequestTtlMinutes),
      {
        buttons: [{ text: copy.linkButton, url }],
      },
    );
  }

  async function ensureConversation(
    link: LinkRecord,
    chatId: number,
    firstText: string,
  ): Promise<string> {
    // One conversation per account, not one per door. The chat's own id is only a fallback for an
    // account that has no conversation yet; otherwise Telegram and the app would each keep their own
    // transcript and she would look like she had forgotten the other door.
    // The thread he is already in wins: switching him into another conversation would show him a
    // history he did not write here. Only a chat with no conversation of its own adopts the account's.
    const existing = await store.getConversationId(chatId);
    if (existing) return existing;
    const accountConversation = await store.findAccountConversation(link.userId);
    if (accountConversation) {
      await store.setConversationId(chatId, link.telegramUserId, accountConversation);
      return accountConversation;
    }
    const created = await store.createConversation(
      link.userId,
      conversationTitle(firstText),
    );
    await store.setConversationId(chatId, link.telegramUserId, created);
    return created;
  }

  function failureText(result: Extract<AgentAnswer, { ok: false }>): string {
    // A streamed turn can end with the router's own sentence; that is what the person reads.
    if (result.sentence) return result.sentence;
    // A code the router named reads the same sentence it reads in the app; the status is only the
    // fallback for a reply that carried no code.
    if (result.routerCode) return copy.failureForRouterCode(result.routerCode);
    return copy.failure[result.code]();
  }

  async function answer(
    link: LinkRecord,
    chatId: number,
    telegramUserId: number,
    message: string,
    options: {
      executionMode?: "chat" | "agent";
      /**
       * True when this turn arrived by voice, or in the voice mode. The router reads a spoken turn
       * differently: he is talking, not filing a request, and the answer will be read out loud.
       */
      voiceTurn?: boolean;
      /**
       * What the transcript keeps, when the words the router reads carry a marker of ours.
       *
       * A recording reaches the router with a line saying it was a recording, because the model has
       * to know that; the thread he reads in the app keeps his own words, without our plumbing.
       */
      storedText?: string;
      /**
       * A picture he sent, or a file whose text was read, when this turn carried one. The direct path
       * puts it in the request; the router path turns a document back into the envelope it has always
       * read, so nothing that still comes to the router changes.
       */
      media?: AgentMedia | null;
      approval?: { requestId: string; originalText: string; payload: Record<string, unknown> | null; objectRef: string | null } | null;
      /** The turn the approval is bound to. Reusing it is what keeps the request id the same. */
      reuseUserMessageId?: string | null;
    } = {},
  ): Promise<AnswerOutcome> {
    let conversationId = await ensureConversation(link, chatId, message);
    // Read with the conversation, not instead of it: the direct door answers in a thread it now also
    // knows the kind of. A failed read is false, so a test thread is the only way to get the flag.
    let conversationIsTest = await store.conversationIsTest(conversationId).catch(() => false);

    // The insert and the history read run together. The row the insert just wrote is left
    // out of the history by its id, so his own message is never sent to the router twice.
    let [userMessageId, rows] = await Promise.all([
      options.reuseUserMessageId
        ? Promise.resolve(options.reuseUserMessageId)
        : store.saveUserMessage(
          conversationId,
          link.userId,
          options.storedText ?? message,
        ),
      store.recentMessages(conversationId, MAX_HISTORY_MESSAGES + 1),
    ]);
    let history: ChatMessageRow[] = rows
      .filter((row) => row.id !== userMessageId)
      .slice(-MAX_HISTORY_MESSAGES);

    // The answer is painted into the chat as it is written. Before this, nothing at all was
    // sent until the whole answer existed: the person watched a typing hint for 4.5-9.8s.
    // The words are the model's, unchanged; only their arrival time is different.
    let liveMessageId: number | null = null;
    let painted = "";
    let paintedAt = 0;
    let firstPieceAt = 0;
    let paintChain: Promise<void> = Promise.resolve();

    const paint = async (text: string, force = false): Promise<void> => {
      const clean = text.trim();
      if (!clean || clean === painted) return;
      const at = now();
      if (liveMessageId === null) {
        const waited = firstPieceAt > 0 ? at - firstPieceAt : 0;
        if (
          !force && clean.length < FIRST_PAINT_CHARS &&
          waited < FIRST_PAINT_WAIT_MS
        ) return;
        const ids = await telegram.sendText(chatId, clean, { markdown: false });
        liveMessageId = ids[0] ?? null;
      } else {
        if (
          !force &&
          (at - paintedAt < PAINT_INTERVAL_MS ||
            clean.length - painted.length < PAINT_MIN_GROWTH)
        ) return;
        await telegram.editText(chatId, liveMessageId, clean, {
          markdown: false,
        });
      }
      painted = clean;
      paintedAt = at;
    };

    const schedulePaint = (text: string): void => {
      if (firstPieceAt === 0) firstPieceAt = now();
      paintChain = paintChain.then(() => paint(text)).catch(() => {});
    };

    // Which prompt path this account runs on, read per turn from its own row. The catch is the
    // point of the read, not a formality: the mode is an experiment, and it must never be the reason
    // a message goes unanswered. A failed read is the current path.
    let promptMode: PromptMode = null;
    try {
      promptMode = await store.promptMode(link.userId);
    } catch (error) {
      log(
        `telegram: prompt mode could not be read, running the current path: ${
          (error as Error).message
        }`,
      );
    }

    // The offer the last turn made, if it made one: the newest document kept in this conversation and
    // the words of her last answer. The model decides whether this turn accepts it; when it does, the
    // job is opened here, in the channel, because starting work is a row and not a tool call.
    const offerDocument = await newestDocumentForConversation(
      documentRest(config.supabaseUrl, config.serviceRoleKey, fetchImpl),
      { userId: link.userId, conversationId },
    ).catch(() => null);
    const lastHerWords = [...history].reverse().find((row) => row.role === "assistant")?.content ?? "";
    // The offer is a fact of the conversation: a document was kept here and she offered it. Her exact
    // words are the best evidence and are used when they are there; the fact stands when they are not,
    // so a lost assistant row cannot quietly disable the offer.
    // On a file turn the document is the one he just sent, and the opener targets it. On any other
    // turn it is the newest document in the conversation, which is the offer she made.
    const sentDocument = options.media?.kind === "document" ? options.media : null;
    const targetDocument = sentDocument?.documentId
      ? { id: sentDocument.documentId, telegramFileId: sentDocument.fileId ?? null }
      : offerDocument;
    const offerOptions = targetDocument
      ? {
        offer: {
          words: lastHerWords.trim() || "عرض عليها تلخيص الملف اللي بعته",
        },
        onOfferAccepted: async () => {
          const queued = await documentRest(config.supabaseUrl, config.serviceRoleKey, fetchImpl)
            .from("agent_task_jobs")
            .insert({
              user_id: link.userId,
              job_type: "document_summary",
              payload: {
                conversation_id: conversationId,
                // The turn, not the book, owns the reply: the summary is delivered under this turn's
                // key, so two asks about one file are two replies and one read.
                user_message_id: userMessageId,
                document_id: targetDocument.id,
                file_id: targetDocument.telegramFileId,
                // The objective carries the document, not the turn. A composer that only knows this
                // turn's attachment writes "the file is not available" for a book that is right here.
                objective: `${message}\n\n[الملف المطلوب موجود في المحادثة — solina-doc:${targetDocument.id}]`,
              },
              idempotency_key: `document_summary:${targetDocument.id}`,
            })
            .then(() => true)
            .catch(() => false);
          return queued === true;
        },
      }
      : {};

    let result = await askAgentStream(
      { config, session, fetchImpl, now },
      {
        userId: link.userId,
        userEmail: link.userEmail,
        conversationId,
        conversationIsTest,
        userMessageId,
        history,
        message,
        executionMode: options.executionMode,
        voiceTurn: options.voiceTurn === true,
        promptMode,
        media: options.media ?? null,
        approval: options.approval ?? null,
        conversationDocument: offerDocument ? { id: offerDocument.id, name: offerDocument.name } : null,
        ...offerOptions,
      },
      { onText: schedulePaint },
    );

    if (!result.ok && result.code === "conversation") {
      // The thread is gone (deleted in the app, or an old id): start a fresh one
      // rather than making the user do it.
      log(
        `telegram: conversation ${conversationId} is unusable, starting a new one`,
      );
      conversationId = await store.createConversation(
        link.userId,
        conversationTitle(message),
      );
      // A conversation that was just made is not a test one.
      conversationIsTest = false;
      await store.setConversationId(chatId, telegramUserId, conversationId);
      userMessageId = await store.saveUserMessage(
        conversationId,
        link.userId,
        options.storedText ?? message,
      );
      history = [];
      result = await askAgentStream(
        { config, session, fetchImpl, now },
        {
          userId: link.userId,
          userEmail: link.userEmail,
          conversationId,
          conversationIsTest,
          userMessageId,
          history: [],
          message,
          executionMode: options.executionMode,
          voiceTurn: options.voiceTurn === true,
          promptMode,
          media: options.media ?? null,
          approval: options.approval ?? null,
        },
        { onText: schedulePaint },
      );
    }

    // Every paint scheduled while the answer was arriving has landed before the final one,
    // so the last edit never races an earlier, shorter one.
    await paintChain;

    if (!result.ok) {
      log(
        `telegram: agent failed for chat ${chatId}: ${result.code} ${result.detail}`,
      );
      // A turn with no message behind it is not a failure he should read about: there is nothing to
      // apologise for and nothing he asked. It is logged and dropped.
      if (result.code === "no_message") return null;
      const sentence = forDelivery(failureText(result));
      // A stream that broke after text arrived keeps what the person already read, with the
      // failure sentence under it. Losing the partial would be worse, and showing it alone would
      // present half an answer as a whole one.
      const partial = (result.partial ?? "").trim();
      const failedText = partial ? `${partial}\n\n${sentence}` : sentence;
      if (
        liveMessageId !== null &&
        await telegram.editText(chatId, liveMessageId, failedText, {
          markdown: false,
        })
      ) return null;
      await telegram.sendText(chatId, failedText, { markdown: false });
      return null;
    }

    // What the caller gets back: the words for the chat, and the router's own verdict on the write
    // the turn carried. The second half is what the approval card reads, so a refusal can never be
    // stamped as done just because the call returned.
    const settled: AnswerOutcome = {
      text: result.text,
      connectorStatus: result.connectorStatus ?? null,
    };

    // The final text replaces the painted one with its real formatting; anything past
    // Telegram's limit goes out as its own message, exactly as before.
    const answerText = await deliverFiles(chatId, result.text, link.userId);
    // His own messages in this conversation, so nothing is attributed to him that he did not say.
    const hisWords = history
      .filter((row) => row.role === "user")
      .map((row) => (typeof row.content === "string" ? row.content : ""))
      .join("\n");
    const delivered = forDelivery(answerText, hisWords, message, result.minimal === true);
    // A write the router stopped is a card, not a sentence: what he already read, one plain line about
    // what will happen, and the two buttons. Nothing has run at this point, and the buttons carry only
    // a decision and the request id.
    if (result.approval) {
      const card = connectorApprovalCard(delivered, result.approval.preview, result.approval.tool);
      const buttons = connectorApprovalButtons(result.approval.request_id);
      if (liveMessageId !== null && await telegram.editText(chatId, liveMessageId, card, { markdown: false, buttons })) return settled;
      await telegram.sendText(chatId, card, { markdown: false, buttons });
      return settled;
    }
    const chunks = splitMessage(delivered, TELEGRAM_MAX_MESSAGE_CHARS);
    if (
      liveMessageId !== null && chunks.length > 0 &&
      await telegram.editText(chatId, liveMessageId, chunks[0], {
        markdown: true,
      })
    ) {
      for (const chunk of chunks.slice(1)) await telegram.sendText(chatId, chunk);
      return settled;
    }
    await telegram.sendText(chatId, delivered);
    return settled;
  }

  /**
   * A file the agent built arrives as the file itself.
   *
   * The answer references it by our own scheme; the object lives in our private bucket, so it is read
   * with the service role and sent as the bytes it is. A reference that cannot be fetched is removed
   * and the person is told the file could not be sent - never left with a link that does nothing.
   */
  async function deliverFiles(chatId: number, text: string, ownerId: string): Promise<string> {
    const objectBase = (() => {
      try {
        return `${new URL(config.supabaseUrl).origin}/storage/v1/object/suly-media`;
      } catch {
        return "";
      }
    })();
    const storageHost = (() => {
      try {
        return new URL(config.supabaseUrl).host;
      } catch {
        return "";
      }
    })();
    const refs = fileRefs(text, objectBase, storageHost, ownerId);
    if (refs.length === 0) {
      // A reference that was refused is still a reference the person can see. Say the file could
      // not be sent and take the marker out, rather than leaving machinery in the chat.
      if (!text.includes(REF_SCHEME)) return text;
      return `${stripAllFileRefs(text)}\n\n${copy.fileNotSent()}`.trim();
    }
    let remaining = text;
    for (const ref of refs.slice(0, 3)) {
      remaining = stripFileRef(remaining, ref);
      let bytes: Uint8Array | null = null;
      try {
        const response = await fetchImpl(ref.url, {
          headers: config.serviceRoleKey
            ? { apikey: config.serviceRoleKey, Authorization: `Bearer ${config.serviceRoleKey}` }
            : {},
        });
        if (response.ok) bytes = new Uint8Array(await response.arrayBuffer());
        else log(`telegram: file fetch failed for chat ${chatId}: ${response.status}`);
      } catch (error) {
        log(`telegram: file fetch threw for chat ${chatId}: ${(error as Error).message}`);
      }
      if (!bytes || bytes.byteLength === 0) {
        remaining = `${remaining}\n\n${copy.fileNotSent()}`.trim();
        continue;
      }
      try {
        await telegram.sendDocument(chatId, ref.name, bytes);
      } catch (error) {
        log(`telegram: sendDocument failed for chat ${chatId}: ${(error as Error).message}`);
        remaining = `${remaining}\n\n${copy.fileNotSent()}`.trim();
      }
    }
    return remaining;
  }

  /**
   * What the account remembers, read straight from the one store the router writes.
   * Service-role on the server side, and the user id comes from the link row, never
   * from the message. A failure returns null so the bot says it could not read it
   * rather than pretending the account remembers nothing.
   */
  async function readAccountMemory(
    userId: string,
    limit = 15,
  ): Promise<{ content: string; kind: string; surface: string | null }[] | null> {
    try {
      const response = await fetchImpl(
        `${config.supabaseUrl}/rest/v1/rpc/suly_account_memory_read`,
        {
          method: "POST",
          headers: {
            apikey: config.serviceRoleKey,
            Authorization: `Bearer ${config.serviceRoleKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ p_user_id: userId, p_query: "", p_limit: limit }),
        },
      );
      if (!response.ok) return null;
      const rows = await response.json();
      if (!Array.isArray(rows)) return null;
      return rows
        .filter((row: any) => typeof row?.content === "string" && row.content.trim())
        .map((row: any) => ({
          content: String(row.content).trim(),
          kind: String(row.kind ?? "note"),
          surface: typeof row.surface === "string" ? row.surface : null,
        }));
    } catch (error) {
      log(`telegram: memory read failed: ${(error as Error).message}`);
      return null;
    }
  }

  /**
   * The vault's rpc, in the shape the media module expects.
   *
   * A key is read here and spent on one transcription request; its value is never logged, returned
   * or put in a message. A failed call is an error the caller turns into one Arabic sentence.
   */
  async function vaultRpc(
    fn: string,
    args: Record<string, unknown>,
  ): Promise<{ data: unknown; error: { message?: string } | null }> {
    try {
      const response = await fetchImpl(
        `${config.supabaseUrl}/rest/v1/rpc/${fn}`,
        {
          method: "POST",
          headers: {
            apikey: config.serviceRoleKey,
            Authorization: `Bearer ${config.serviceRoleKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(args),
        },
      );
      if (!response.ok) {
        return { data: null, error: { message: await response.text() } };
      }
      return { data: await response.json(), error: null };
    } catch (error) {
      return { data: null, error: { message: (error as Error).message } };
    }
  }

  /** Bytes as base64, for the data URL a picture travels as. Chunked so a photo cannot blow the stack. */
  function bytesToBase64(bytes: Uint8Array): string {
    let binary = "";
    const chunk = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunk) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
    }
    return btoa(binary);
  }

  /**
   * Whether these bytes are a PDF, whatever the file is called.
   *
   * The header is the file's own claim about itself and it is the only one worth trusting here: a
   * name can be wrong, a mime type can be generic, and a reader chosen by either loses the text.
   */
  function looksBinary(bytes: Uint8Array): boolean {
    const head = bytes.subarray(0, Math.min(bytes.length, 512));
    for (const byte of head) if (byte === 0) return true;
    return false;
  }

  function looksLikePdfBytes(bytes: Uint8Array): boolean {
    const head = bytes.subarray(0, Math.min(bytes.length, 1024));
    return new TextDecoder("latin1").decode(head).includes("%PDF-");
  }

  async function describeAttachment(
    attachment: NonNullable<ParsedUpdate["attachment"]>,
  ): Promise<{
    message: string;
    text: string | null;
    reason: string | null;
    pages?: number | null;
    pagesRead?: number | null;
    samples?: ReadonlyArray<{ page: number; text: string }>;
  } | null> {
    if (attachment.kind !== "document") return null;
    if (attachment.fileSize > TELEGRAM_MAX_INBOUND_FILE_BYTES) return null;
    const name = attachment.fileName ?? "ملف";
    // The reader is chosen by the bytes, not by the name. A text file called «كتاب.pdf» used to be
    // handed to the PDF reader because of its extension and lose its text entirely: the same silent
    // empty as a scan, and just as much a lie. So the file is fetched once, and what it is decides
    // who reads it.
    const fetched = await telegram.downloadFile(attachment.fileId);
    if (!fetched.ok) {
      log(`telegram: document download failed: ${fetched.error}`);
      return { message: `[ملف ما اتنزّلش: ${name}] ${fetched.error}`, text: null, reason: "unreadable" };
    }
    const looksPdf = isPdfFile(attachment.mimeType, attachment.fileName) || looksLikePdfBytes(fetched.file.bytes);
    if (looksPdf) {
      const pdfDownload = fetched;
      // The file is read as a document: its own page count, its text up to a bound sized to a book,
      // and three samples read from the first, the middle and the last page. The old single call
      // stopped at forty pages and twenty thousand characters, so a book was its own front matter and
      // a three-hundred-page file could be described as forty pages.
      let pdf: Awaited<ReturnType<typeof extractPdfDocument>> | null = null;
      try {
        pdf = await extractPdfDocument(new Uint8Array(pdfDownload.file.bytes), { maxChars: BOOK_TEXT_LIMIT });
        log(
          `telegram: pdf ${name}: ${pdf.numPages} pages, read ${pdf.pagesRead}, ${pdf.text.length} chars, ${pdf.samples.length} samples`,
        );
      } catch (error) {
        log(`telegram: pdf ${name}: pdfjs could not read the file: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (pdf) {
        return {
          message: `[محتوى الملف: ${name}]\n${pdf.text}`,
          text: pdf.text,
          reason: null,
          pages: pdf.numPages,
          pagesRead: pdf.pagesRead,
          samples: pdf.samples,
        };
      }
      // pdfjs failed, so the dependency-free reader gets one attempt. It reads raw streams: text or
      // nothing, and nothing is named as the reader's failure rather than as the file being unclear.
      const outcome = await readPdfText(pdfDownload.file.bytes);
      log(`telegram: pdf ${name}: fallback reader ${outcome.kind}`);
      if (outcome.kind !== "text") {
        return { message: pdfMessageFor(name, outcome), text: null, reason: outcome.kind, pages: null, pagesRead: null, samples: [] };
      }
      return { message: `[محتوى الملف: ${name}]\n${outcome.text}`, text: outcome.text, reason: null, pages: null, pagesRead: null, samples: [] };
    }
    // Not a PDF and not text: a format we do not open, named as such rather than decoded into noise.
    if (looksBinary(fetched.file.bytes) && !isTextLikeFile(attachment.mimeType, attachment.fileName)) {
      log(`telegram: ${name}: binary file, no reader`);
      return null;
    }
    const text = new TextDecoder("utf-8", { fatal: false })
      .decode(fetched.file.bytes)
      .replace(/\u0000/g, "")
      .trim();
    log(`telegram: file ${attachment.fileName ?? "ملف"}: ${text.length} chars`);
    if (!text) return { message: "", text: null, reason: "empty" };
    // Named apart from the `name` above: both are in this function's scope, and the duplicate made the
    // module fail to load rather than fail a test. Found by deno check, not by the suite.
    const textName = attachment.fileName ?? "ملف";
    return { message: `[محتوى الملف: ${textName}]\n${text.slice(0, MAX_EXTRACTED_CHARS)}`, text, reason: null };
  }

  async function handleCommand(
    update: ParsedUpdate,
    link: LinkRecord | null,
  ): Promise<void> {
    const chatId = update.chatId as number;
    const telegramUserId = update.telegramUserId as number;
    const command = update.command as { name: string; args: string };

    switch (command.name) {
      case "start": {
        // t.me/<bot>?start=CODE: Telegram opens the chat with the code already in the box, so the
        // person presses send and is linked. The same code path as a pasted message.
        const startCode = command.args ? normalizeLinkCode(command.args) : null;
        if (startCode) {
          await handleLinkCode(update, link, startCode);
          return;
        }
        await telegram.sendText(
          chatId,
          link
            ? copy.startLinked(link.userEmail)
            : copy.startUnlinked(update.firstName),
        );
        return;
      }
      case "link":
        if (link) {
          await telegram.sendText(
            chatId,
            copy.linkAlreadyLinked(link.userEmail),
          );
          return;
        }
        // The code path is the one he asked for: the site mints, he types. The URL flow stays
        // wired underneath until the code path has been seen working live.
        await telegram.sendText(chatId, copy.code.howTo(), { markdown: false });
        return;
      case "unlink":
        if (!link) {
          await telegram.sendText(chatId, copy.notLinked());
          return;
        }
        await store.deleteLink(telegramUserId);
        await store.setConversationId(chatId, telegramUserId, null);
        await telegram.sendText(chatId, copy.unlinked(), { markdown: false });
        return;
      case "new":
        if (!link) {
          await telegram.sendText(chatId, copy.refusal(), { markdown: false });
          return;
        }
        await store.setConversationId(chatId, telegramUserId, null);
        await telegram.sendText(chatId, copy.newConversation(), {
          markdown: false,
        });
        return;
      case "voice": {
        if (!link) {
          await telegram.sendText(chatId, copy.refusal(), { markdown: false });
          return;
        }
        const intent = readVoiceModeCommand(command) ?? "status";
        if (intent === "status") {
          await telegram.sendText(
            chatId,
            copy.voiceMode.status(await voiceModeOn(chatId)),
            { markdown: false },
          );
          return;
        }
        const enabled = intent === "on";
        if (!(await switchVoiceMode(chatId, telegramUserId, enabled))) {
          await telegram.sendText(chatId, copy.voiceMode.failed(), {
            markdown: false,
          });
          return;
        }
        await telegram.sendText(
          chatId,
          enabled ? copy.voiceMode.on() : copy.voiceMode.off(),
          { markdown: false },
        );
        return;
      }
      case "memory":
        if (!link) {
          await telegram.sendText(chatId, copy.refusal(), { markdown: false });
          return;
        }
        await telegram.sendText(chatId, copy.memory(await readAccountMemory(link.userId)), {
          markdown: false,
        });
        return;
      case "account":
        if (!link) {
          await telegram.sendText(chatId, copy.refusal(), { markdown: false });
          return;
        }
        await telegram.sendText(
          chatId,
          copy.account(link.userEmail, link.linkedAt),
          { markdown: false },
        );
        return;
      case "help":
        await telegram.sendText(chatId, copy.help(), { markdown: false });
        return;
      default:
        await telegram.sendText(chatId, copy.unknownCommand(), {
          markdown: false,
        });
    }
  }

  async function handleAttachment(
    update: ParsedUpdate,
    link: LinkRecord,
  ): Promise<void> {
    const chatId = update.chatId as number;
    const attachment = update.attachment;
    if (!attachment) return;

    if (attachment.fileSize > TELEGRAM_MAX_INBOUND_FILE_BYTES) {
      await telegram.sendText(chatId, copy.attachment.tooLarge(20), {
        markdown: false,
      });
      return;
    }
    if (attachment.kind === "photo") {
      // A picture he sends is a question about the picture, and the direct path can look at it. The
      // bytes are downloaded here and travel as a data URL: a Telegram file link carries the bot
      // token, and a token in a provider's request body is a secret spent on a third party. A failed
      // download keeps the sentence he used to get, because that is the truth in that case.
      const download = await telegram.downloadFile(attachment.fileId);
      if (!download.ok) {
        log(`telegram: photo download failed: ${download.error}`);
        await telegram.sendText(chatId, copy.attachment.photo(), { markdown: false });
        return;
      }
      const mimeType = attachment.mimeType ?? "image/jpeg";
      const dataUrl = `data:${mimeType};base64,${bytesToBase64(download.file.bytes)}`;
      // His own words if he wrote any. "الصورة دي" is not an instruction, it names what he sent, so
      // the thread keeps what he actually sent and not the phrase we handed the model.
      const caption = update.text?.trim() ?? "";
      await withTyping(
        chatId,
        () =>
          answer(link, chatId, update.telegramUserId as number, caption || "الصورة دي", {
            media: { kind: "photo", dataUrl, mimeType },
            storedText: caption || "[صورة]",
          }),
      );
      return;
    }
    if (attachment.kind === "voice" || attachment.kind === "audio") {
      await withTyping(chatId, () => answerVoice(update, link, attachment));
      return;
    }
    if (attachment.kind !== "document") {
      await telegram.sendText(chatId, copy.attachment.media(), {
        markdown: false,
      });
      return;
    }
    if (!isPdfFile(attachment.mimeType, attachment.fileName)
      && !isTextLikeFile(attachment.mimeType, attachment.fileName)) {
      // Name the format rather than saying "I cannot read this file": he should know what to send
      // instead, and a file we do not open is not the same as a file we failed to open.
      await telegram.sendText(chatId, copy.attachment.unsupportedType(attachment.fileName ?? attachment.mimeType ?? ""), {
        markdown: false,
      });
      return;
    }
    const described = await describeAttachment(attachment);
    if (!described) {
      // The file was fetched and something went wrong opening it; that is a failure to name, not a
      // refusal to try.
      await telegram.sendText(chatId, copy.attachment.couldNotOpen(attachment.fileName ?? "الملف"), {
        markdown: false,
      });
      return;
    }
    // A file she keeps. The text travels in the envelope so the router can write its parts down; what
    // reaches the model is the router's business, and it is a reference, not the file.
    //
    // A file with no text of its own is not the end of the turn either: it reaches the model as the
    // facts - its name, that nothing was read from it, and the reader's verdict - and she says it in
    // her own words. No sentence of ours is written for her, and no empty envelope is ever sent.
    const DOCUMENT_ENVELOPE_LIMIT = 12000;
    const name = attachment.fileName ?? "ملف";
    const documentText = described.text?.trim() ?? "";
    log(
      `telegram: ${name}: ${documentText.length} chars${documentText ? "" : `, no text (${described.reason ?? "unknown"})`}`,
    );
    // The file is kept before the turn is answered, so a later job can read all of it. A file that
    // could not be kept is still answered: the turn carries the opening and says the whole is not
    // held, rather than pretending it is somewhere.
    let documentId: string | null = null;
    let documentTruncated = false;
    if (documentText) {
      const documentConversationId = await ensureConversation(link, chatId, name).catch(() => null);
      const kept = await storeDocument(
        documentRest(config.supabaseUrl, config.serviceRoleKey, fetchImpl),
        {
          userId: link.userId,
          name,
          text: documentText,
          mime: attachment.mimeType ?? null,
          source: "telegram",
          // The conversation and the file: the offer she makes is kept by the conversation, and the
          // file id lets the summary job read the pages this turn could not carry.
          conversationId: documentConversationId,
          telegramFileId: attachment.fileId,
        },
      ).catch(() => null);
      documentId = kept?.id ?? null;
      documentTruncated = kept?.truncated === true;
      log(
        `telegram: ${name}: kept ${kept ? `${kept.parts} parts as ${kept.id}` : "nothing"}`,
      );
    }
    await withTyping(
      chatId,
      () =>
        // His own words, and only his own. The marker is what the thread keeps, not what she is
        // asked about: a file with no words must not read as an instruction to act on it.
        answer(link, chatId, update.telegramUserId as number, update.text?.trim() || "", {
          media: {
            kind: "document",
            name,
            text: documentText.slice(0, DOCUMENT_ENVELOPE_LIMIT),
            // The real length, so the envelope can say "first N of M" instead of letting the model
            // believe the turn carries the whole file.
            textTotalChars: documentText.length,
            reason: documentText ? null : described.reason ?? null,
            documentId,
            fileId: attachment.fileId,
            truncated: documentTruncated,
            bytes: attachment.fileSize,
            // The extractor marks every page it reads, so the count is the file's own, not a guess.
            pages: described.pages ?? null,
            pagesRead: described.pagesRead ?? null,
            samples: described.samples ?? [],
          },
          storedText: update.text?.trim() || `[ملف: ${name}]`,
        }),
    );
  }

  /**
   * A recording: the words are heard first, then answered like any other message.
   *
   * The answer path is the same one a typed message takes, so history, the session and the router
   * see no difference except the marker that says the words came from a recording. A recording
   * that cannot be heard gets one Arabic sentence and the turn ends there - no empty message is
   * ever sent to the router in its place.
   */
  async function answerVoice(
    update: ParsedUpdate,
    link: LinkRecord,
    attachment: NonNullable<ParsedUpdate["attachment"]>,
  ): Promise<void> {
    const chatId = update.chatId as number;
    const download = await telegram.downloadFile(attachment.fileId);
    if (!download.ok) {
      log(`telegram: voice download failed: ${download.error}`);
      await telegram.sendText(chatId, copy.attachment.unreadable(), {
        markdown: false,
      });
      return;
    }

    const heard = await hearVoice({
      bytes: download.file.bytes,
      mime: attachment.mimeType,
      filename: attachment.fileName,
      userId: link.userId,
      rpc: vaultRpc,
      // The channel's fetch takes a string; the media module's takes a string, URL or Request.
      fetchImpl: (input, init) => fetchImpl(String(input), init),
    });

    if (!heard.ok) {
      log(`telegram: voice not heard: ${attachment.kind}`);
      await telegram.sendText(
        chatId,
        heard.failure ?? copy.attachment.unreadable(),
        { markdown: false },
      );
      return;
    }

    // The confidence and the words-per-second are the two numbers that decide whether a recording was
    // heard or invented. They are logged on every voice turn so the next mishearing can be measured
    // instead of argued about.
    log(
      `telegram: voice heard, ${heard.text.length} chars, ${heard.seconds ?? 0}s, ` +
        `confidence ${heard.confidence ?? "none"}, unclear ${heard.unclear}`,
    );
    const message = update.text
      ? `${update.text}\n\n${heard.marker}`
      : heard.marker;
    // A recording is not a request for a recording. Sending a voice note used to switch the voice
    // mode on for the chat and keep it on until he said otherwise, so one recording in the morning
    // meant every answer after it arrived spoken - on 15 Dec he got one he never asked for and said
    // «ما قلتلهاش... خليها دلوقتي ما تبعتش أي صوت». What a person says is what he wants answered;
    // how she answers is his choice, made in words («ابعتيلي صوت») or with «وضع الصوت».
    const reply = await answer(
      link,
      chatId,
      update.telegramUserId as number,
      message,
      {
        // The router reads the marker; the thread he opens in the app reads his own words. A
        // recording nobody could hear has no words to show, and a blank row reads as a bug.
        storedText: stripVoiceMarker(message) || copy.attachment.voiceUnclearStored(),
      },
    );
    // Already on because he turned it on: the answer to his recording is still spoken. Nothing here
    // switches it on.
    if (await voiceModeOn(chatId)) await sendSpoken(chatId, link, reply?.text ?? null);
  }

  /**
   * The hosts a reply may link to: our own site, plus this project's storage, where a file he asked
   * for actually lives. Everything else is a vendor's domain and is not sent to him.
   */
  const linkHosts = (() => {
    try {
      return [new URL(config.supabaseUrl).hostname.toLowerCase()];
    } catch {
      return [];
    }
  })();

  /**
   * A reply as he receives it: every link that is not ours is taken out before it is sent.
   *
   * A skill can return a provider's sign-in URL, and a vendor domain in a chat with a friend is our
   * plumbing in his face. The connect page is ours, the file he asked for is on our storage, and
   * anything else is dropped.
   */
  function forDelivery(text: string, hisWords = "", hisQuestion = "", minimal = false): string {
    // The one-call path in minimal_chat.ts is the persona and nothing else, by his instruction:
    // its words go out as the model wrote them, with only the channel's formatting on the way.
    if (minimal) return stripMarkdownEmphasis(stripControlBlocks(text));
    // One guard set, one order, one owner. This used to compose its own chain here, in its own order,
    // with its own set - which meant the router and the bot were two products that happened to share
    // a model. It now calls the same function the router calls, so a guard added or reordered on one
    // door is a guard on every door, and the only thing left that is Telegram's own is the formatting
    // it does on the way out: control blocks stripped, emphasis flattened, then the shared guards.
    // The channel's own failure sentences are not model answers, and the load-excuse guard would
    // rewrite them: they are the fixed words this door promises, so they leave untouched.
    if (isFailureText(text)) return stripMarkdownEmphasis(stripControlBlocks(text));
    return stripMarkdownEmphasis(finalizeReply(stripControlBlocks(text), {
      hisMessage: hisQuestion,
      hisWords: hisWords || hisQuestion,
      storageHosts: linkHosts,
      door: "telegram",
    }));
  }

  /**
   * Whether a reply is one of the channel's own failure sentences rather than an answer.
   */
  function isFailureText(text: string): boolean {
    const clean = text.trim();
    if (!clean) return true;
    if (clean === NO_TOOL_WORDS.trim() || clean === PRESSURE_ANSWER.trim()) return true;
    for (const sentence of Object.values(OWNED_SENTENCES)) {
      if (typeof sentence === "string" && clean === sentence.trim()) return true;
    }
    return false;
  }

  /**
   * The answer, spoken.
   *
   * The typed answer has already landed, so a failure here is not the answer failing: it is the
   * recording failing, and it says only that, in one sentence, without naming anyone.
   */
  async function sendSpoken(
    chatId: number,
    link: LinkRecord,
    reply: string | null,
  ): Promise<void> {
    if (!reply || !reply.trim()) return;
    // A failure is never spoken. A recording is made of an answer and nothing else.
    const spoken = forDelivery(reply);
    if (
      isFailureText(reply) || isFailureText(spoken) ||
      spoken.trim() === PLAIN_FAILURE.trim()
    ) {
      log("telegram: answer not spoken, it is a failure sentence");
      return;
    }
    const audio = await speakAnswer({
      text: spoken,
      userId: link.userId,
      rpc: vaultRpc,
      fetchImpl: (input, init) => fetchImpl(String(input), init),
    });
    if (!audio.ok) {
      log(`telegram: answer not spoken: ${audio.failure ?? ""}`);
      await telegram.sendText(
        chatId,
        audio.failure ?? copy.attachment.unreadable(),
        { markdown: false },
      );
      return;
    }
    try {
      await telegram.sendVoice(
        chatId,
        audio.bytes,
        audio.mime,
        audio.seconds ?? undefined,
      );
    } catch (error) {
      log(`telegram: sendVoice failed: ${(error as Error).message}`);
    }
  }

  /**
   * A pressed connector-approval button.
   *
   * Identity comes from the Telegram user, never from the button: the row must belong to the linked
   * account and be inside the approval window, or nothing runs and he is told the request is stale.
   */
  async function handleConnectorCallback(update: ParsedUpdate): Promise<void> {
    const parsed = parseConnectorCallback(update.callbackData);
    if (!parsed) return;
    const chatId = Number(update.chatId);
    const telegramUserId = Number(update.telegramUserId);
    const link = await store.getLink(telegramUserId);
    if (!link) {
      if (update.callbackId) await telegram.answerCallbackQuery(update.callbackId, copy.refusal());
      return;
    }
    if (update.callbackId) {
      await telegram.answerCallbackQuery(
        update.callbackId,
        parsed.decision === "approved" ? "تمام، بنفّذ" : "تمام، مش هينفّذ",
      );
    }
    const row = await store.connectorApproval(parsed.requestId, link.userId).catch(() => null);
    if (!row) {
      await telegram.sendText(chatId, CONNECTOR_STALE_WORDS, { markdown: false });
      return;
    }
    await decideConnectorApproval(link, chatId, telegramUserId, row, parsed.decision, update.messageId ?? null);
  }

  /** Yes runs the write he approved, no runs nothing, and the card says which happened. */
  async function decideConnectorApproval(
    link: LinkRecord,
    chatId: number,
    telegramUserId: number,
    row: ConnectorApprovalRow,
    decision: "approved" | "denied",
    cardMessageId: number | null,
  ): Promise<void> {
    // The channel's own clock, not the machine's: a test drives time, and so does a replay.
    if (now() - Date.parse(row.createdAt) > CONNECTOR_APPROVAL_TTL_MS) {
      if (cardMessageId !== null) await telegram.editText(chatId, cardMessageId, CONNECTOR_STALE_WORDS, { markdown: false });
      else await telegram.sendText(chatId, CONNECTOR_STALE_WORDS, { markdown: false });
      return;
    }
    if (decision === "denied") {
      if (cardMessageId !== null) await telegram.editText(chatId, cardMessageId, CONNECTOR_DENIED_WORDS, { markdown: false });
      else await telegram.sendText(chatId, CONNECTOR_DENIED_WORDS, { markdown: false });
      return;
    }
    if (cardMessageId !== null) await telegram.editText(chatId, cardMessageId, "⏳ بنفّذ…", { markdown: false });
    // The press does not go back to the model. The row carries what the card showed - the payload, the
    // tool, the object - and the shared executor consumes the single-use claim before it writes, so a
    // second tap, a retry or a replay runs nothing. The text is never re-sent and never re-composed.
    const outcome = await connectorWrite({ row, userId: link.userId });
    const words = outcome.ok ? connectorRanWords(outcome.result) : outcome.words;
    if (cardMessageId !== null) await telegram.editText(chatId, cardMessageId, words, { markdown: false });
    else await telegram.sendText(chatId, words, { markdown: false });
  }

  /**
   * What the card says once the write has run.
   *
   * "Done" is claimed only for a result that names the tool it executed. The executor can also come
   * back saying the provider was not connected, the account was ambiguous, the payload did not fit the
   * tool, or the write was blocked - each of those is a write that did not happen, and the card says
   * so rather than the reassuring word.
   */
  function connectorRanWords(result: unknown): string {
    const record = (result ?? {}) as Record<string, unknown>;
    if (typeof record.toolSlug === "string") return CONNECTOR_DONE_WORDS;
    if ("unavailable" in record || "refused" in record || "blocked" in record) return CONNECTOR_NOT_RUN_WORDS;
    return CONNECTOR_UNKNOWN_WORDS;
  }

  /**
   * A device approval button. The button carries only a job id and a yes/no; who pressed it
   * comes from the Telegram user, and that user is resolved to an account before anything is
   * decided. The card is left in place and the outcome arrives as its own message, so what was
   * approved stays readable.
   */
  async function handleDeviceCallback(update: ParsedUpdate): Promise<void> {
    const chatId = update.chatId as number;
    const parsed = deviceApprovals.parseDeviceCallback(update.callbackData);
    if (!parsed || !update.telegramUserId) {
      await telegram.answerCallbackQuery(update.callbackId ?? "", "مش فاهم الطلب ده");
      return;
    }
    let result;
    try {
      result = await deviceApprovals.decide({
        telegramUserId: update.telegramUserId,
        jobId: parsed.jobId,
        decision: parsed.decision,
      });
    } catch (error) {
      log(`telegram: device decision failed: ${(error as Error).message}`);
      await telegram.answerCallbackQuery(update.callbackId ?? "", "حصلت مشكلة");
      return;
    }
    await telegram.answerCallbackQuery(update.callbackId ?? "", result.reply);
    await telegram.sendText(chatId, result.reply, { markdown: false });
  }

  /**
   * A mail approval button. The button carries only an approval id and a yes/no; who pressed it comes
   * from the Telegram user. The claim is single-use, so a double tap answers "already decided" and
   * sends nothing, and a send that fails says so instead of going quiet.
   */
  async function handleMailCallback(update: ParsedUpdate): Promise<void> {
    const chatId = update.chatId as number;
    const parsed = parseMailCallback(update.callbackData);
    if (!parsed || !update.telegramUserId) {
      await telegram.answerCallbackQuery(update.callbackId ?? "", "مش فاهم الطلب ده");
      return;
    }
    let result;
    try {
      result = await mailApprovals.decide({
        telegramUserId: update.telegramUserId,
        approvalId: parsed.approvalId,
        decision: parsed.decision,
        chatId: update.chatId ?? null,
      });
    } catch (error) {
      log(`telegram: mail decision failed: ${(error as Error).message}`);
      await telegram.answerCallbackQuery(update.callbackId ?? "", "حصلت مشكلة");
      return;
    }
    await telegram.answerCallbackQuery(update.callbackId ?? "", result.reply);
    await telegram.sendText(chatId, result.reply, { markdown: false });
  }

  /**
   * One update, with the one catch that speaks.
   *
   * Nine paths inside handleUpdate can throw and none of them had a reply of its own: a throw became
   * a log line that died with the isolate and the person got nothing. This catches them all in one
   * place, logs the update id, the kind and the command so the real cause is readable, and says one
   * sentence in the chat - but only when nothing has been sent yet for this chat, because a second
   * bubble after a delivered answer turns a small failure into a visible one.
   */
  async function guardedUpdate(update: ParsedUpdate): Promise<void> {
    const chatId = update.chatId ?? 0;
    spokeFor.set(chatId, false);
    try {
      await handleUpdate(update);
    } catch (error) {
      const kind = update.kind ?? "unknown";
      const command = update.command ? ` /${update.command.name}` : "";
      log(
        `telegram: update ${update.updateId} failed (${kind}${command}, chat ${chatId}): ${
          (error as Error)?.message ?? String(error)
        }`,
      );
      if (!spokeFor.get(chatId)) {
        await telegram.sendText(chatId, copy.failureLine(), { markdown: false }).catch(() => undefined);
      }
    }
  }

  /**
   * The reflex reaction, at the turn boundary rather than inside any one answer path.
   *
   * A reaction placed inside `answer` only fires for the paths that go through `answer`, and the
   * measurement that found this was a plain text turn that recorded nothing at all. The turn starts
   * here and ends here whatever route it takes, so the reflex belongs here: one entrance, one exit,
   * and it works for text, photo, voice, document and a webhook retry by construction.
   *
   * Two conditions, both his: a turn that answers in under a second does not flicker, and a message
   * we have already reacted to is never reacted to twice.
   */
  const reactedTo = new Set<number>();
  const reflexDelayMs = deps.reflexDelayMs ?? 600;

  async function withReflex<T>(update: ParsedUpdate, run: () => Promise<T>): Promise<T> {
    const chatId = Number(update.chatId ?? 0);
    const messageId = Number(update.messageId ?? 0);
    if (!chatId || !messageId || reactedTo.has(messageId)) return await run();
    const place = () => {
      if (reactedTo.has(messageId)) return;
      reactedTo.add(messageId);
      // Fire and forget: the reaction is a courtesy, so its failure can never cost the turn.
      telegram.setMessageReaction(chatId, messageId, WORKING_REACTION).catch(() => {});
    };
    // Zero means "place it now": a test watches the placement without waiting, and a caller that
    // wants the reflex on every turn can ask for it.
    const timer = reflexDelayMs <= 0 ? null : setTimeout(place, reflexDelayMs);
    if (reflexDelayMs <= 0) place();
    try {
      return await run();
    } finally {
      if (timer !== null) clearTimeout(timer);
      // The reaction stays. His words, 16 Dec: «انا مش عايز التفاعل يتمسح، عايز التفاعل يفضل
      // موجود». Clearing it on turn end made it a flicker, and a flicker is noise: the mark is
      // that she saw the message, and a mark that disappears has said nothing.
    }
  }

  async function handleUpdate(update: ParsedUpdate): Promise<void> {
    return await withReflex(update, () => dispatchUpdate(update));
  }

  async function dispatchUpdate(update: ParsedUpdate): Promise<void> {
    const chatId = update.chatId;
    const telegramUserId = update.telegramUserId;
    if (!chatId || !telegramUserId) return;

    const link = await store.getLink(telegramUserId);
    if (update.command) {
      await handleCommand(update, link);
      return;
    }
    // A message that is nothing but a code is a linking attempt, and it never reaches the model.
    const code = update.text ? normalizeLinkCode(update.text) : null;
    if (code) {
      await handleLinkCode(update, link, code);
      return;
    }
    if (!link) {
      // The one thing this channel must never do: answer a stranger as if they
      // were the account holder.
      await telegram.sendText(chatId, copy.refusal(), { markdown: false });
      return;
    }
    if (update.attachment) {
      // The webhook answered Telegram 200 before this ran, so anything that throws here would leave
      // him with nothing at all - which is what happened at 15:41 on a book-sized PDF. A failure on
      // the attachment path always says so in the chat.
      try {
        await handleAttachment(update, link);
      } catch (error) {
        log(`telegram: attachment handling failed: ${(error as Error).message}`);
        await telegram.sendText(chatId, copy.attachment.couldNotOpen(update.attachment.fileName ?? "الملف"), {
          markdown: false,
        }).catch(() => undefined);
      }
      return;
    }
    if (update.kind === "callback_query") {
      // Two kinds of card can be pressed in this chat, and each answers only its own buttons.
      if (parseMailCallback(update.callbackData)) await handleMailCallback(update);
      else if (parseConnectorCallback(update.callbackData)) await handleConnectorCallback(update);
      else await handleDeviceCallback(update);
      return;
    }
    if (update.text) {
      // A typed «موافق» / «لأ» answers a waiting device approval instead of going to the
      // model. Only while a job is actually waiting, so ordinary conversation is untouched.
      const typedConnector = readTypedConnectorDecision(update.text);
      if (typedConnector) {
        const pending = await store.newestConnectorApproval(link.userId).catch(() => null);
        if (pending && now() - Date.parse(pending.createdAt) <= CONNECTOR_APPROVAL_TTL_MS) {
          await decideConnectorApproval(link, chatId, telegramUserId, pending, typedConnector, null);
          return;
        }
      }
      const typed = deviceApprovals.readTypedDecision(update.text);
      if (typed) {
        const jobId = await deviceApprovals.pendingJobId(telegramUserId).catch(
          (error) => {
            log(`telegram: pending approval lookup failed: ${(error as Error).message}`);
            return null;
          },
        );
        if (jobId) {
          const result = await deviceApprovals.decide({
            telegramUserId,
            jobId,
            decision: typed,
          });
          await telegram.sendText(chatId, result.reply, { markdown: false });
          return;
        }
      }
      const said = update.text as string;
      // The mode is a channel affordance, so it is switched here and never costs a model call:
      // «وضع الصوت» said as a request, and not as a remark, is the whole test.
      const modeIntent = readVoiceModeIntent(said);
      if (modeIntent) {
        if (modeIntent === "status") {
          await telegram.sendText(
            chatId,
            copy.voiceMode.status(await voiceModeOn(chatId)),
            { markdown: false },
          );
          return;
        }
        const enabled = modeIntent === "on";
        if (!(await switchVoiceMode(chatId, telegramUserId, enabled))) {
          await telegram.sendText(chatId, copy.voiceMode.failed(), {
            markdown: false,
          });
          return;
        }
        await telegram.sendText(
          chatId,
          enabled ? copy.voiceMode.on() : copy.voiceMode.off(),
          { markdown: false },
        );
        return;
      }
      // A voice request is answered on the chat path: the words are a request for a recording, not
      // a task for the tool router, and routing them was how a failed turn got spoken out loud.
      const asked = wantsVoice(said);
      const voiceOn = await voiceModeOn(chatId);
      const reply = await withTyping(
        chatId,
        () =>
          answer(
            link,
            chatId,
            telegramUserId,
            said,
            { ...(asked ? { executionMode: "chat" as const } : {}), voiceTurn: voiceOn },
          ),
      );
      // He asked for a voice, or the mode is on: either way the answer he already got is also
      // spoken. The words are the same words; this adds the recording, it does not produce a
      // second answer.
      if (asked || voiceOn) await sendSpoken(chatId, link, reply?.text ?? null);
    }
  }

  /**
   * A code typed in the chat. The site minted it for an account; this is where the chat becomes
   * that account. One use, ten minutes, and a lock after five wrong tries.
   */
  async function handleLinkCode(
    update: ParsedUpdate,
    link: LinkRecord | null,
    code: string,
  ): Promise<void> {
    const chatId = update.chatId as number;
    const telegramUserId = update.telegramUserId as number;
    if (update.chatType !== "private") {
      await telegram.sendText(chatId, copy.code.group(), { markdown: false });
      return;
    }
    if (link) {
      await telegram.sendText(chatId, copy.code.alreadyLinked(), {
        markdown: false,
      });
      return;
    }
    const outcome = await codeLinking.redeem({
      telegramUserId,
      chatId,
      code,
      username: update.username,
      firstName: update.firstName,
    });
    if (outcome.kind === "linked") {
      // The chat starts a new thread for the account it just became.
      await store.setConversationId(chatId, telegramUserId, null);
      await telegram.sendText(chatId, copy.code.linked(), { markdown: false });
      return;
    }
    const words = outcome.kind === "unknown"
      ? copy.code.unknown(outcome.remaining)
      : outcome.kind === "expired"
      ? copy.code.expired()
      : outcome.kind === "used"
      ? copy.code.used()
      : copy.code.locked(outcome.minutes);
    log(`telegram: a code was refused for chat ${chatId}: ${outcome.kind}`);
    await telegram.sendText(chatId, words, { markdown: false });
  }

  async function verifySession(
    accessToken: string,
  ): Promise<{ userId: string; email: string | null } | null> {
    const response = await fetchImpl(`${config.supabaseUrl}/auth/v1/user`, {
      headers: {
        apikey: config.anonKey,
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (!response.ok) return null;
    const payload = (await response.json().catch(() => ({}))) as {
      id?: string;
      email?: string;
    };
    if (!payload.id) return null;
    return { userId: payload.id, email: (payload.email ?? "").trim() || null };
  }

  async function completeLink(request: Request): Promise<Response> {
    let body: Record<string, unknown> = {};
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return json({ ok: false, message: copy.linkPage.missing() }, 400);
    }
    const secret = typeof body.t === "string" ? body.t.trim() : "";
    const accessToken = typeof body.access_token === "string"
      ? body.access_token.trim()
      : "";
    if (!secret || !accessToken) {
      return json({ ok: false, message: copy.linkPage.missing() }, 400);
    }

    // Verify the session before spending the link: a wrong password must leave
    // the link usable.
    const user = await verifySession(accessToken);
    if (!user) {
      return json({ ok: false, message: copy.linkPage.badSession() }, 401);
    }

    // Invite-only, on the server. A Google account that signed in without an invite exists, and
    // without this line it could tie a Telegram chat to itself and start asking the agent questions
    // on his keys. Asked before the link is spent, so a person who is admitted a minute later can use
    // the same link instead of asking for a new one.
    let admitted: boolean;
    try {
      admitted = await store.isAdmitted(user.userId);
    } catch (error) {
      log(
        `telegram: admission could not be read for a link: ${
          (error as Error).message
        }`,
      );
      return json({ ok: false, message: copy.linkPage.admissionUnavailable() }, 503);
    }
    if (!admitted) {
      log(`telegram: refused a link for an account that was never invited`);
      return json({ ok: false, message: copy.linkPage.notAdmitted() }, 403);
    }

    const consumed = await store.consumeLinkRequest(secret);
    if (!consumed.ok) {
      const message = consumed.reason === "expired"
        ? copy.linkPage.expired()
        : consumed.reason === "used"
        ? copy.linkPage.used()
        : consumed.reason === "too_many_attempts"
        ? copy.linkPage.tooMany()
        : copy.linkPage.unknown();
      return json({ ok: false, message }, 400);
    }

    await store.saveLink({
      telegramUserId: consumed.telegramUserId,
      userId: user.userId,
      userEmail: user.email,
      telegramUsername: null,
      telegramFirstName: null,
      linkedAt: new Date(now()).toISOString(),
    });
    // A new account may have different history: start the Telegram thread clean.
    await store.setConversationId(
      consumed.chatId,
      consumed.telegramUserId,
      null,
    );

    background(
      telegram
        .sendText(consumed.chatId, copy.linkConfirmed(user.email), {
          markdown: false,
        })
        .then(() => {})
        .catch((error) =>
          log(
            `telegram: could not confirm the link in chat: ${
              (error as Error).message
            }`,
          )
        ),
    );
    log(
      `telegram: linked telegram user ${consumed.telegramUserId} to account ${user.userId}`,
    );
    return json({ ok: true, email: user.email });
  }

  function renderLink(request: Request): Response {
    const url = new URL(request.url);
    const secret = (url.searchParams.get("t") ?? "").trim();
    if (!secret) {
      return new Response(copy.linkPage.missing(), {
        status: 400,
        headers: HTML_HEADERS,
      });
    }
    return new Response(
      renderLinkPage({
        secret,
        firstName: null,
        username: null,
        supabaseUrl: config.supabaseUrl,
        anonKey: config.anonKey,
        completeUrl: `${config.publicBaseUrl}/link/complete`,
        callbackUrl: `${config.publicBaseUrl}/link/callback?t=${
          encodeURIComponent(secret)
        }`,
        ttlMinutes: config.linkRequestTtlMinutes,
      }),
      { status: 200, headers: HTML_HEADERS },
    );
  }

  /**
   * A message a background job finished.
   *
   * The job never speaks to Telegram itself: it hands the words here, and this writes them into the same
   * conversation and sends them through the same path a live answer takes - same filters, same split,
   * same chat. The text is the job's stored result; nothing is recomposed at delivery time, because a
   * report that is rebuilt here would be a guess about what the job found.
   *
   * Authenticated with the service role key, which only our own functions hold. A caller that is not
   * one of ours gets 401 and nothing is sent.
   */
  async function handleDeliver(request: Request): Promise<Response> {
    const authorization = request.headers.get("authorization") ?? "";
    const presented = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    if (!config.serviceRoleKey || !secretsMatch(config.serviceRoleKey, presented)) {
      log("telegram: refused a delivery with a wrong or missing service token");
      return json({ ok: false, error: "unauthorized" }, 401);
    }
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const chatId = Number(body.chat_id);
    const userId = typeof body.user_id === "string" ? body.user_id : "";
    const text = typeof body.text === "string" ? body.text.trim() : "";
    const conversationId = typeof body.conversation_id === "string" ? body.conversation_id : null;
    if (!Number.isFinite(chatId) || !userId || !text) {
      return json({ ok: false, error: "chat_id, user_id and text are required" }, 400);
    }
    // The job names the person it ran for. The chat must belong to that same account, or this endpoint
    // would be a way to post into someone else's chat with our own key.
    const telegramUserId = Number(body.telegram_user_id ?? chatId);
    const link = await store.getLink(telegramUserId).catch(() => null);
    if (!link || link.userId !== userId) {
      log(`telegram: refused a delivery for a chat that belongs to another account`);
      return json({ ok: false, error: "chat belongs to another account" }, 403);
    }
    const delivered = forDelivery(text);
    if (!delivered.trim()) return json({ ok: false, error: "nothing to deliver" }, 422);
    const deliveryId = typeof body.delivery_id === "string" && body.delivery_id.trim()
      ? body.delivery_id.trim()
      : null;
    const jobId = typeof body.job_id === "string" && body.job_id.trim() ? body.job_id.trim() : null;
    // A delivery that has already gone out is not sent again, whatever called it.
    //
    // On 15 Dec at 18:29 the same text reached him thirteen minutes after the first time, with no
    // message from him in between, and this door had no key of any kind: no job id, no delivery id,
    // no unique row. The key is the caller's delivery id when it sends one, and the chat plus the
    // exact text when it does not - so a caller that was never taught to send an id is covered too.
    const textSha = await sha256Hex(delivered);
    const deliveryKey = deliveryId ? `id:${deliveryId}` : `text:${chatId}:${textSha}`;
    if (
      !(await store.claimDelivery({
        deliveryKey,
        deliveryId,
        jobId,
        chatId,
        userId,
        conversationId,
        textSha256: textSha,
      }))
    ) {
      log(`telegram: refused a repeat delivery ${deliveryKey}`);
      return json({ ok: true, duplicate: true, delivery_id: deliveryId });
    }
    if (conversationId) {
      await store.saveAssistantMessage(conversationId, userId, delivered, { deliveryId, jobId }).catch((error) => {
        log(`telegram: delivered but could not store the message: ${(error as Error).message}`);
      });
    }
    const chunks = splitMessage(delivered, TELEGRAM_MAX_MESSAGE_CHARS);
    const sent: number[] = [];
    for (const chunk of chunks) sent.push(...await telegram.sendText(chatId, chunk));
    return json({ ok: true, sent });
  }

  async function handleWebhook(request: Request): Promise<Response> {
    if (!status.configured) {
      log(`telegram: update received while not configured (${status.reason})`);
      return json({ ok: true, configured: false, reason: status.reason });
    }
    const secretHeader = request.headers.get("x-telegram-bot-api-secret-token");
    if (
      !config.webhookSecret || !secretsMatch(config.webhookSecret, secretHeader)
    ) {
      log("telegram: rejected an update with a missing or wrong secret token");
      return json({ ok: false, error: "unauthorized" }, 401);
    }

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return json({ ok: true, ignored: "body was not JSON" });
    }

    const update = parseUpdate(payload);
    if (!rememberUpdate(update.updateId)) {
      return json({ ok: true, duplicate: true });
    }
    // The Set above only knows what this one instance has seen, and an instance does not live long
    // enough to remember a redelivery thirteen minutes later. The durable claim is what makes a
    // redelivery a no-op on any instance, whatever Telegram does.
    if (!(await store.claimUpdate(update.updateId, update.chatId ?? 0))) {
      log(`telegram: update ${update.updateId} was already handled`);
      return json({ ok: true, duplicate: true });
    }
    if (update.kind === "unsupported") {
      log(`telegram: ignoring update ${update.updateId}: ${update.reason}`);
      return json({ ok: true, ignored: update.reason });
    }

    const chatId = update.chatId ?? 0;
    background(enqueue(chatId, () => guardedUpdate(update)));
    return json({ ok: true });
  }

  return async function handler(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = routePath(url.pathname);
    const method = request.method.toUpperCase();

    if (method === "OPTIONS") return new Response(null, { status: 204 });
    if (method === "GET" && (path === "/" || path === "/health")) {
      return json({
        ok: true,
        service: "telegram-webhook",
        configured: status.configured,
        reason: status.reason,
        limits: {
          message_chars: 4096,
          chat_messages_per_second: 1,
          file_in_mb: 20,
          file_out_mb: 50,
        },
      });
    }
    if (method === "GET" && path === "/link") {
      // Links already sitting in old chats point at this route. Send the reader to the page
      // instead of the source code, carrying the token through untouched.
      return new Response(null, {
        status: 302,
        headers: { Location: `https://solina.suly.cloud/link/${url.search}` },
      });
    }
    if (method === "GET" && path === "/link/callback") {
      // A page never leaves a function: the site owns the page, the function only carries the token
      // to it. This route used to render HTML from here, which meant the completion URL on that page
      // pointed back at the function base instead of the site.
      return new Response(null, {
        status: 302,
        headers: { Location: `https://solina.suly.cloud/link/callback${url.search}` },
      });
    }
    if (method === "POST" && path === "/link/complete") {
      return await completeLink(request);
    }
    if (method === "POST" && path === "/deliver") {
      return await handleDeliver(request);
    }
    if (method === "POST" && (path === "/" || path === "/webhook")) {
      return await handleWebhook(request);
    }
    return json({ ok: false, error: "not found" }, 404);
  };
}

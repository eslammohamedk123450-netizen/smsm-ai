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

import type { AccountDirectory } from "./account.ts";
import { type AgentFailureCode, askAgent, requestIdForCallback } from "./agent.ts";
import {
  bootStatus,
  type ChannelConfig,
  ownerIdentity,
  readiness,
  TELEGRAM_MAX_INBOUND_FILE_BYTES,
  TELEGRAM_MAX_OUTBOUND_FILE_BYTES,
} from "./config.ts";
import { copy } from "./copy.ts";
import {
  createInviteGate,
  findInvite,
  inviteIntent,
  inviteUrl,
} from "./invites.ts";
import { createInviteTools } from "./invite_tools.ts";
import {
  downloadFile,
  extractFileLinks,
  fileNameFor,
  stripFileLink,
  tidyText,
} from "./files.ts";
import { telegramBotUrl } from "./linking.ts";
import type { SessionProvider } from "./session.ts";
import type { MediaResourceType, MediaUploader } from "./media.ts";
import type { Speech } from "./speech.ts";
import { STT_CONFIDENT, wantsVoice } from "./speech.ts";
import type { ChatMessageRow, LinkRecord, TelegramStore } from "./store.ts";
import type { FetchLike, TelegramClient } from "./telegram_api.ts";
import { type ParsedUpdate, parseUpdate } from "./updates.ts";

/** A single answer never carries more files than this. */
const MAX_FILES_PER_ANSWER = 3;

/** The two button prefixes. Telegram caps callback data at 64 bytes; a uuid and a prefix fit. */
const APPROVE_PREFIX = "ap:";
const CANCEL_PREFIX = "no:";

/** How many preview lines are shown. Beyond this the message stops being readable on a phone. */
const MAX_PREVIEW_LINES = 14;

/** A preview value as one readable line: a string as it is, anything else as compact text. */
function previewValue(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    return value.map((entry) => previewValue(entry)).filter(Boolean).join("، ");
  }
  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .map(([key, inner]) => `${key}: ${previewValue(inner)}`)
      .filter((line) => !line.endsWith(": "))
      .join("\n");
  }
  return "";
}

/**
 * The preview, as the person reads it before saying yes.
 *
 * Every line comes from the router's own preview object; nothing is composed here and no model
 * summarises it. A preview that cannot be rendered still shows the agent's own sentence, because a
 * write must never be approved blind.
 */
export function approvalMessage(
  text: string,
  approval: { tool: string | null; preview: Record<string, unknown> | null },
): string {
  const lines: string[] = [];
  const preview = approval.preview;
  if (preview) {
    for (const [key, value] of Object.entries(preview)) {
      const rendered = previewValue(value);
      if (!rendered) continue;
      lines.push(`• ${key}: ${rendered}`);
      if (lines.length >= MAX_PREVIEW_LINES) break;
    }
  }
  const header = text.trim() || "الطلب ده محتاج موافقتك قبل ما يتنفّذ.";
  if (lines.length === 0) {
    return `${header}\n\n${copy.approval.noPreview()}`;
  }
  return `${header}\n\n${lines.join("\n")}`;
}

/**
 * What a file with no caption says to the agent.
 *
 * The router needs a user message with text in it, and the file alone is not one. These are the
 * person's own act written plainly, so the agent reads the file instead of asking what was meant.
 */
const PHOTO_ONLY_MESSAGE = "شوف الصورة اللي بعتّها";
const FILE_ONLY_MESSAGE = "اقرأ الملف اللي بعتّه";
const VIDEO_ONLY_MESSAGE = "شوف الفيديو اللي بعتّه";

export interface HandlerDeps {
  config: ChannelConfig;
  store: TelegramStore;
  telegram: TelegramClient;
  session: SessionProvider;
  /** Optional: the name on the account, used in the greeting after linking. */
  directory?: AccountDirectory;
  /** Optional: voice in and voice out. Without it the channel stays text-only. */
  speech?: Speech;
  /** Optional: registers a picture, a document or a video so the router can read it. */
  media?: MediaUploader;
  fetchImpl?: FetchLike;
  now?: () => number;
  logger?: (line: string) => void;
  /** Runs a task after the response is sent. Edge functions use waitUntil. */
  background?: (task: Promise<void>) => void;
}

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8" };
/**
 * The mint endpoint is called by the web app from its own origin, so it answers
 * with CORS headers. It authenticates with a bearer token, never a cookie, so a
 * wildcard origin cannot be turned into a logged-in request.
 */
const CORS_HEADERS = {
  ...JSON_HEADERS,
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "600",
};

function corsJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: CORS_HEADERS,
  });
}
const MAX_HISTORY_MESSAGES = 19;
const MAX_EXTRACTED_CHARS = 12_000;
const TYPING_INTERVAL_MS = 4500;
const SEEN_UPDATES_LIMIT = 500;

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

/**
 * Binary document types that must never be read as text.
 *
 * A .docx is a zip whose mime type reads "openxmlformats...", and the text check below matched the
 * letters "xml" inside it, so a Word file was decoded as UTF-8 and the model was handed a page of
 * binary as if it were the document. These go to the router, which reads them properly.
 */
const BINARY_MIME = /^(application\/pdf|application\/msword|application\/vnd\.openxmlformats|application\/vnd\.ms-|application\/zip|image\/|audio\/|video\/)/i;

export function isTextLikeFile(
  mimeType: string | null,
  fileName: string | null,
): boolean {
  if (mimeType && BINARY_MIME.test(mimeType.trim())) return false;
  if (mimeType && /^text\//i.test(mimeType)) return true;
  if (mimeType && /(json|xml|csv|yaml|x-sh|javascript)/i.test(mimeType)) {
    return true;
  }
  const extension = (fileName ?? "").split(".").pop()?.toLowerCase() ?? "";
  return TEXT_EXTENSIONS.has(extension);
}

/**
 * A file the router can actually read, and how to register it.
 *
 * The router extracts PDF and DOCX text itself, reads pictures with a vision model and reads video
 * with a video-capable model, and it refuses the whole request for a type it cannot handle. So the
 * kind is decided here, before anything is downloaded: a type it would refuse is answered here in
 * one honest sentence. Old .doc is deliberately absent, because the router only reads .docx.
 */
export function readableAttachmentKind(
  mimeType: string | null,
  fileName: string | null,
): { resourceType: MediaResourceType; mimeType: string; fallbackName: string } | null {
  const mime = (mimeType ?? "").split(";")[0].trim().toLowerCase();
  const extension = (fileName ?? "").split(".").pop()?.toLowerCase() ?? "";
  if (mime === "application/pdf" || extension === "pdf") {
    return {
      resourceType: "raw",
      mimeType: "application/pdf",
      fallbackName: "document.pdf",
    };
  }
  const docx =
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (mime === docx || extension === "docx") {
    return { resourceType: "raw", mimeType: docx, fallbackName: "document.docx" };
  }
  const pictureMimes = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif",
    "image/heic",
    "image/heif",
    "image/avif",
  ];
  if (pictureMimes.includes(mime)) {
    return {
      resourceType: "image",
      mimeType: mime,
      fallbackName: `document.${mime.split("/")[1]}`,
    };
  }
  const videoMimes = ["video/mp4", "video/webm", "video/quicktime", "video/x-m4v"];
  if (videoMimes.includes(mime)) {
    return {
      resourceType: "video",
      mimeType: mime,
      fallbackName: `video.${mime.split("/")[1]}`,
    };
  }
  return null;
}

/**
 * A video's mime type, when the gateway will take it.
 *
 * Telegram reports video/quicktime for an iPhone clip and sometimes nothing at all, so the file name
 * is the second opinion. Only the four types the storage gateway allows are accepted; anything else
 * is answered in words instead of being uploaded and refused.
 */
export function videoMimeFor(
  mimeType: string | null,
  fileName: string | null,
): string | null {
  const allowed = ["video/mp4", "video/webm", "video/quicktime", "video/x-m4v"];
  const mime = (mimeType ?? "").split(";")[0].trim().toLowerCase();
  if (allowed.includes(mime)) return mime;
  const extension = (fileName ?? "").split(".").pop()?.toLowerCase() ?? "";
  const byExtension: Record<string, string> = {
    mp4: "video/mp4",
    webm: "video/webm",
    mov: "video/quicktime",
    m4v: "video/x-m4v",
  };
  return byExtension[extension] ?? null;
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
  const { config, store, telegram, session } = deps;
  const speech = deps.speech ?? null;
  const fetchImpl: FetchLike = deps.fetchImpl ??
    ((input, init) => fetch(input, init));
  const now = deps.now ?? (() => Date.now());
  const log = deps.logger ?? ((line: string) => console.log(line));
  const background = deps.background ?? ((task: Promise<void>) => {
    task.catch((error) =>
      log(`telegram: background task failed: ${(error as Error).message}`)
    );
  });

  const seenUpdates = new Set<number>();
  const chatQueues = new Map<number, Promise<void>>();
  const status = bootStatus(config);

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

  async function withTyping(
    chatId: number,
    work: () => Promise<void>,
  ): Promise<void> {
    await telegram.sendChatAction(chatId);
    const timer = setInterval(() => {
      void telegram.sendChatAction(chatId);
    }, TYPING_INTERVAL_MS);
    try {
      await work();
    } finally {
      clearInterval(timer);
    }
  }

  async function ensureConversation(
    link: LinkRecord,
    chatId: number,
    firstText: string,
  ): Promise<string> {
    const existing = await store.getConversationId(chatId);
    if (existing) return existing;
    const created = await store.createConversation(
      link.userId,
      conversationTitle(firstText),
    );
    await store.setConversationId(chatId, link.telegramUserId, created);
    return created;
  }

  const inviteGate = createInviteGate({ fetchImpl, now });
  const invites = createInviteTools({
    supabaseUrl: config.supabaseUrl,
    serviceRoleKey: config.serviceRoleKey,
    fetchImpl,
    logger: log,
  });

  /**
   * His own invite balance, and a link when he asks for one.
   *
   * The numbers come from the database that owns them, never from a guess, and
   * a link is minted by the lane's function, not here. If the page is not
   * answering the code is not offered; if the database will not answer, he is
   * told that instead of a number.
   */
  async function answerInviteQuestion(
    chatId: number,
    link: LinkRecord,
    intent: "balance" | "link",
  ): Promise<boolean> {
    const state = await invites.state(link.userId);
    if (!state) {
      await telegram.sendText(chatId, copy.inviteUnknown(), {
        markdown: false,
      });
      return true;
    }
    if (intent === "balance" || state.left <= 0) {
      await telegram.sendText(chatId, copy.inviteBalance(state), {
        markdown: false,
      });
      return true;
    }
    const code = await invites.create(link.userId);
    if (!code) {
      await telegram.sendText(chatId, copy.inviteUnknown(), {
        markdown: false,
      });
      return true;
    }
    if (!(await inviteGate.isLive(code))) {
      log(`telegram: invite ${code} minted, but the page does not answer`);
      await telegram.sendText(chatId, copy.inviteUnavailable(), {
        markdown: false,
      });
      return true;
    }
    await telegram.sendText(chatId, copy.inviteLink(inviteUrl(code), state), {
      markdown: false,
    });
    return true;
  }

  /**
   * A stranger who arrives with an invite gets the link back, cleaned, and the
   * next step. Nothing is spent here: the page owns that. The link is only
   * offered when the page actually answers, so the lane shipping their page
   * turns this on by itself, and nobody is handed a dead URL in the meantime.
   */
  async function answerInvite(
    chatId: number,
    text: string,
  ): Promise<boolean> {
    const invite = findInvite(text);
    if (!invite) return false;
    const live = await inviteGate.isLive(invite.code);
    log(
      `telegram: invite ${invite.code} in chat ${chatId}, page ${
        live ? "answers" : "does not answer"
      }`,
    );
    await telegram.sendText(
      chatId,
      live ? copy.inviteReceived(invite.url) : copy.inviteUnavailable(),
      { markdown: false },
    );
    return true;
  }

  /** The host our own storage answers on: only its links are files we send. */
  const storageHost = (() => {
    try {
      return new URL(config.supabaseUrl).host;
    } catch {
      return "";
    }
  })();

  /**
   * Where an object of ours is fetched from, and with what.
   *
   * A file handed over as `solina-file:<path>` lives in our private bucket, so the channel reads it with
   * the service role and sends the bytes as the file itself. The key comes from the answer the router
   * produced - nothing here rebuilds a path from a file name.
   */
  const objectBase = (() => {
    try {
      return `${new URL(config.supabaseUrl).origin}/storage/v1/object/suly-media`;
    } catch {
      return "";
    }
  })();
  const objectHeaders: Record<string, string> = config.serviceRoleKey
    ? {
      apikey: config.serviceRoleKey,
      Authorization: `Bearer ${config.serviceRoleKey}`,
    }
    : {};

  /**
   * A file the agent made arrives as a file.
   *
   * The router leaves a signed URL in the answer; a signed URL expires and it
   * carries our project hostname, which the owner must never see. So the bytes
   * are fetched and uploaded with sendDocument, and the link is taken out of
   * the text either way. When the bytes cannot be fetched the owner is told
   * plainly instead of being handed a link that dies in an hour.
   */
  /** Eight seconds: long enough that a normal answer never triggers it. */
  const SLOW_TURN_NOTICE_MS = 8_000;

  /** The picture's own name, cleaned up, as the caption: what it is, in his words. */
  function imageCaption(filename: string): string {
    const base = filename
      .replace(/\.[a-z0-9]{2,5}$/i, "")
      .replace(/[-_]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return base.length > 0 && base.length <= 120 ? base : "الصورة";
  }

  async function deliverFiles(
    chatId: number,
    text: string,
  ): Promise<string> {
    const links = extractFileLinks(text, storageHost, objectBase);
    if (links.length === 0) return text;

    let remaining = text;
    let failed = false;
    for (const file of links.slice(0, MAX_FILES_PER_ANSWER)) {
      const name = fileNameFor(file);
      const download = await downloadFile(file.url, {
        fetchImpl,
        maxBytes: TELEGRAM_MAX_OUTBOUND_FILE_BYTES,
        headers: objectHeaders,
      });
      if (!download.ok) {
        log(
          `telegram: file download failed for chat ${chatId}: ${download.error}`,
        );
        failed = true;
        remaining = stripFileLink(remaining, file);
        continue;
      }
      // A picture goes out as a picture, the way a person sends one, with a caption
      // that says what it is. Anything else stays a file: a PDF is never dressed up
      // as a photo, and a failed photo falls back to the document rather than vanishing.
      const isImage = /^image\//i.test(download.mimeType ?? "");
      try {
        const caption = isImage ? imageCaption(name) : undefined;
        const messageId = isImage
          ? await telegram.sendPhoto(chatId, download.bytes, {
            mimeType: download.mimeType,
            filename: name,
            caption,
          })
          : await telegram.sendDocument(chatId, download.bytes, {
            filename: name,
            mimeType: download.mimeType,
          });
        log(
          `telegram: sent ${isImage ? "photo" : "document"} ${name} (${download.bytes.byteLength} bytes, ${download.mimeType}) to chat ${chatId} as message ${messageId}`,
        );
      } catch (error) {
        log(
          `telegram: send failed for chat ${chatId}: ${
            (error as Error).message
          }`,
        );
        if (isImage) {
          try {
            await telegram.sendDocument(chatId, download.bytes, {
              filename: name,
              mimeType: download.mimeType,
            });
          } catch {
            failed = true;
          }
        } else {
          failed = true;
        }
      }
      remaining = stripFileLink(remaining, file);
    }

    remaining = tidyText(remaining);
    if (failed) {
      remaining = remaining.length > 0
        ? `${remaining}\n\n${copy.files.notSent()}`
        : copy.files.notSent();
    }
    return remaining;
  }

  function failureText(code: AgentFailureCode): string {
    return copy.failure[code]();
  }

  /**
   * Registers a file against this conversation and this exact user message.
   *
   * Returns the ids to send with the request, or null when the file did not reach the library.
   * Null is not a detail to swallow: the router would then answer as if nothing was sent, and the
   * person would be told about a file the agent never saw.
   */
  async function registerAttachment(
    link: LinkRecord,
    conversationId: string,
    messageId: string,
    file: {
      bytes: Uint8Array;
      mimeType: string;
      filename: string;
      resourceType: MediaResourceType;
    },
  ): Promise<string[] | null> {
    if (!deps.media) {
      log("telegram: no media uploader is configured, so the file cannot be registered");
      return null;
    }
    try {
      const minted = await session.forUser(link.userId, link.userEmail);
      const uploaded = await deps.media.uploadFile({
        accessToken: minted.accessToken,
        conversationId,
        messageId,
        bytes: file.bytes,
        mimeType: file.mimeType,
        filename: file.filename,
        resourceType: file.resourceType,
      });
      return uploaded ? [uploaded.assetId] : null;
    } catch (error) {
      log(`telegram: file registration failed: ${(error as Error).message}`);
      return null;
    }
  }

  /** The sentence for a file that did not reach the library, in the words for its kind. */
  function attachmentFailedText(kind: MediaResourceType): string {
    if (kind === "image") return copy.attachment.photoFailed();
    if (kind === "video") return copy.attachment.videoFailed();
    return copy.attachment.fileFailed();
  }

  async function answer(
    link: LinkRecord,
    chatId: number,
    telegramUserId: number,
    message: string,
    options: {
      replyToMessageId?: number;
      agentMessage?: string;
      attachment?: {
        bytes: Uint8Array;
        mimeType: string;
        filename: string;
        resourceType: MediaResourceType;
      };
      /** Set on the tap that approves a preview: the request id and the words it covered. */
      approval?: { requestId: string; originalText: string; tapRequestId?: string };
    } = {},
  ): Promise<void> {
    let conversationId = await ensureConversation(link, chatId, message);
    const history: ChatMessageRow[] = await store.recentMessages(
      conversationId,
      MAX_HISTORY_MESSAGES,
    );
    let userMessageId = await store.saveUserMessage(
      conversationId,
      link.userId,
      message,
    );
    let mediaAssetIds: string[] = [];
    if (options.attachment) {
      const registered = await registerAttachment(
        link,
        conversationId,
        userMessageId,
        options.attachment,
      );
      if (!registered) {
        await telegram.sendText(
          chatId,
          attachmentFailedText(options.attachment.resourceType),
          { markdown: false },
        );
        return;
      }
      mediaAssetIds = registered;
    }

    // A turn that runs long says so once, and only while it is still running. The
    // line is cancelled the moment the answer exists, so a nine-second answer never
    // reads as two replies one second apart.
    let answered = false;
    const slowTurnLine = setTimeout(() => {
      if (answered) return;
      void telegram
        .sendText(chatId, copy.slowTurn(), { markdown: false })
        .catch(() => {});
    }, SLOW_TURN_NOTICE_MS);
    let result = await (async () => {
      try {
        return await askAgent(
          { config, session, fetchImpl, now },
          {
            userId: link.userId,
            userEmail: link.userEmail,
            conversationId,
            userMessageId,
            history,
            message: options.agentMessage ?? message,
            mediaAssetIds,
            approval: options.approval,
          },
        );
      } finally {
        answered = true;
        clearTimeout(slowTurnLine);
      }
    })();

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
      await store.setConversationId(chatId, telegramUserId, conversationId);
      userMessageId = await store.saveUserMessage(
        conversationId,
        link.userId,
        message,
      );
      // The file was registered against the old message, which the router will not accept for this
      // conversation, so it is registered again against the new one.
      mediaAssetIds = [];
      if (options.attachment) {
        const registered = await registerAttachment(
          link,
          conversationId,
          userMessageId,
          options.attachment,
        );
        if (!registered) {
          await telegram.sendText(
            chatId,
            attachmentFailedText(options.attachment.resourceType),
            { markdown: false },
          );
          return;
        }
        mediaAssetIds = registered;
      }
      result = await askAgent(
        { config, session, fetchImpl, now },
        {
          userId: link.userId,
          userEmail: link.userEmail,
          conversationId,
          userMessageId,
          history: [],
          message: options.agentMessage ?? message,
          mediaAssetIds,
          approval: options.approval,
        },
      );
    }

    if (!result.ok) {
      log(
        `telegram: agent failed for chat ${chatId}: ${result.code} ${result.detail}`,
      );
      await telegram.sendText(chatId, failureText(result.code), {
        markdown: false,
      });
      return;
    }

    // A write the agent stopped before running is shown with what it would do, and a tap on the
    // button below it is the owner's approval. Nothing here widens what the router asked for: the
    // preview and the two identifiers travel back exactly as they arrived.
    if (result.approval) {
      const approval = result.approval;
      const body = approvalMessage(result.text, approval);
      await telegram.sendText(chatId, body, {
        markdown: false,
        buttons: [
          { text: copy.approval.approveButton(), callbackData: `${APPROVE_PREFIX}${approval.requestId}` },
          { text: copy.approval.cancelButton(), callbackData: `${CANCEL_PREFIX}${approval.requestId}` },
        ],
      });
      return;
    }

    // A generated file goes out as the file itself, and the answer text loses
    // the temporary link that carried it.
    const answerText = await deliverFiles(chatId, result.text);

    // Voice is opt-in, never automatic: a spoken reply spends the owner's
    // ElevenLabs credits. The message itself has to ask for it, whether it
    // arrived as text or as a voice note.
    if (wantsVoice(message) && speech) {
      const spoken = await speech.speak({
        userId: link.userId,
        text: answerText,
      });
      if (spoken.ok) {
        try {
          await telegram.sendVoice(chatId, spoken.bytes, {
            mimeType: spoken.mimeType,
            replyToMessageId: options.replyToMessageId,
          });
          return;
        } catch (error) {
          log(
            `telegram: sendVoice failed, sending text instead: ${
              (error as Error).message
            }`,
          );
        }
      } else {
        log(
          `telegram: speech failed for chat ${chatId}: ${spoken.code} ${spoken.detail}`,
        );
        if (spoken.code === "too_long") {
          await telegram.sendText(chatId, copy.voice.tooLong(), {
            markdown: false,
          });
        }
      }
    }
    await telegram.sendText(chatId, answerText);
  }

  /**
   * A voice note: hear it, show what was heard, then answer it as a message.
   * The transcript is sent as a reply to the voice note so the owner can see
   * what the bot heard - an Arabic transcription that came out wrong should be
   * visible, not buried in a strange answer.
   */
  async function handleVoice(
    update: ParsedUpdate,
    link: LinkRecord,
  ): Promise<void> {
    const chatId = update.chatId as number;
    const attachment = update.attachment as NonNullable<ParsedUpdate["attachment"]>;

    if (attachment.fileSize > TELEGRAM_MAX_INBOUND_FILE_BYTES) {
      await telegram.sendText(chatId, copy.attachment.tooLarge(20), {
        markdown: false,
      });
      return;
    }
    if (!speech) {
      await telegram.sendText(chatId, copy.voice.notHeard(), {
        markdown: false,
      });
      return;
    }
    const download = await telegram.downloadFile(attachment.fileId);
    if (!download.ok) {
      log(`telegram: voice download failed: ${download.error}`);
      await telegram.sendText(chatId, copy.voice.notHeard(), {
        markdown: false,
      });
      return;
    }
    const heard = await speech.transcribe({
      userId: link.userId,
      bytes: download.file.bytes,
      mimeType: attachment.mimeType ?? "audio/ogg",
    });
    if (!heard.ok) {
      log(
        `telegram: transcription failed for chat ${chatId}: ${heard.code} ${heard.detail}`,
      );
      await telegram.sendText(
        chatId,
        heard.code === "empty" ? copy.voice.silent() : copy.voice.notHeard(),
        { markdown: false },
      );
      return;
    }
    log(
      `telegram: heard ${heard.text.length} chars from chat ${chatId} (confidence ${
        heard.confidence ?? "n/a"
      })`,
    );
    await telegram.sendText(chatId, copy.voice.heard(heard.text), {
      markdown: false,
      replyToMessageId: update.messageId ?? undefined,
    });
    await withTyping(
      chatId,
      () =>
        answer(link, chatId, update.telegramUserId as number, heard.text, {
          replyToMessageId: update.messageId ?? undefined,
          // The stored message stays exactly what he said. Only the turn the
          // router sees carries the doubt, so a low-confidence transcript is
          // confirmed before anything is acted on.
          agentMessage: heard.confidence !== null && heard.confidence < STT_CONFIDENT
            ? `${heard.text}\n\n[ملاحظة من القناة: الرسالة دي جاية من تسجيل صوتي والتفريغ مش مؤكد (ثقة ${
              Math.round(heard.confidence * 100)
            }%). لو مش متأكد إنك سمعت صح، اسأله «قصدك كذا؟» واستنى ردّه، ومتنفذش أي حاجة قبل ما يأكد.]`
            : undefined,
        }),
    );
  }

  async function describeAttachment(
    attachment: NonNullable<ParsedUpdate["attachment"]>,
  ): Promise<string | null> {
    if (attachment.kind !== "document") return null;
    if (attachment.fileSize > TELEGRAM_MAX_INBOUND_FILE_BYTES) return null;
    if (!isTextLikeFile(attachment.mimeType, attachment.fileName)) return null;
    const download = await telegram.downloadFile(attachment.fileId);
    if (!download.ok) {
      log(`telegram: document download failed: ${download.error}`);
      return null;
    }
    const text = new TextDecoder("utf-8", { fatal: false })
      .decode(download.file.bytes)
      .replace(/\u0000/g, "")
      .trim();
    if (!text) return null;
    const name = attachment.fileName ?? "ملف";
    return `[محتوى الملف: ${name}]\n${text.slice(0, MAX_EXTRACTED_CHARS)}`;
  }

  /**
   * The one-tap handoff, Telegram side: /start <code> arrives from the link the
   * app opened. The code was minted for a signed-in user, so redeeming it links
   * the account without a second sign-in - and the code is spent on the way in.
   */
  async function redeemHandoff(
    code: string,
    update: ParsedUpdate,
  ): Promise<void> {
    const chatId = update.chatId as number;
    const telegramUserId = update.telegramUserId as number;
    const redeemed = await store.redeemHandoffCode(code, telegramUserId);
    if (!redeemed.ok) {
      log(
        `telegram: handoff code refused for chat ${chatId}: ${redeemed.reason}`,
      );
      await telegram.sendText(
        chatId,
        redeemed.reason === "expired"
          ? copy.handoff.expired()
          : redeemed.reason === "used"
          ? copy.handoff.used()
          : copy.handoff.unknown(),
        { markdown: false },
      );
      return;
    }
    await store.saveLink({
      telegramUserId,
      userId: redeemed.userId,
      userEmail: redeemed.userEmail,
      telegramUsername: update.username,
      telegramFirstName: update.firstName,
      linkedAt: new Date(now()).toISOString(),
    });
    await store.setConversationId(chatId, telegramUserId, null);
    log(
      `telegram: linked telegram user ${telegramUserId} to account ${redeemed.userId} through a handoff code`,
    );
    await telegram.sendText(
      chatId,
      copy.linkConfirmed(redeemed.userEmail),
      { markdown: false },
    );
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
        // /start <code> is the app's one-tap handoff. An already-linked account
        // is greeted instead: a code must never silently move a chat to a
        // different account.
        if (command.args && !link) {
          await redeemHandoff(command.args, update);
          return;
        }
        if (!link) {
          if (await answerInvite(chatId, update.text ?? "")) return;
          await telegram.sendText(chatId, copy.inviteOnly(), {
            markdown: false,
          });
          return;
        }
        // A linked account greets by the name on the account.
        const accountName = deps.directory
          ? await deps.directory.displayName(link.userId)
          : null;
        await telegram.sendText(
          chatId,
          copy.startLinked(link.userEmail, accountName),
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
        if (await answerInvite(chatId, update.text ?? "")) return;
        await telegram.sendText(chatId, copy.inviteOnly(), {
          markdown: false,
        });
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
      // A picture is read, not refused: it goes to the same library the app uploads to, and the
      // router turns the registered asset into an image part for a vision model.
      const download = await telegram.downloadFile(attachment.fileId);
      if (!download.ok) {
        log(`telegram: photo download failed: ${download.error}`);
        await telegram.sendText(chatId, copy.attachment.photoFailed(), {
          markdown: false,
        });
        return;
      }
      const caption = (update.text ?? "").trim();
      await withTyping(
        chatId,
        () =>
          answer(link, chatId, update.telegramUserId as number, caption || PHOTO_ONLY_MESSAGE, {
            replyToMessageId: update.messageId ?? undefined,
            // Telegram re-encodes photos as JPEG; the file it hands back is always one.
            attachment: {
              bytes: download.file.bytes,
              mimeType: "image/jpeg",
              filename: "telegram-photo.jpg",
              resourceType: "image",
            },
          }),
      );
      return;
    }
    if (attachment.kind === "voice" || attachment.kind === "audio") {
      await handleVoice(update, link);
      return;
    }
    if (attachment.kind === "video") {
      const mimeType = videoMimeFor(attachment.mimeType, attachment.fileName);
      if (!mimeType) {
        await telegram.sendText(chatId, copy.attachment.media(), {
          markdown: false,
        });
        return;
      }
      const download = await telegram.downloadFile(attachment.fileId);
      if (!download.ok) {
        log(`telegram: video download failed: ${download.error}`);
        await telegram.sendText(chatId, copy.attachment.videoFailed(), {
          markdown: false,
        });
        return;
      }
      const caption = (update.text ?? "").trim();
      await withTyping(
        chatId,
        () =>
          answer(link, chatId, update.telegramUserId as number, caption || VIDEO_ONLY_MESSAGE, {
            replyToMessageId: update.messageId ?? undefined,
            attachment: {
              bytes: download.file.bytes,
              mimeType,
              filename: attachment.fileName ?? "telegram-video.mp4",
              resourceType: "video",
            },
          }),
      );
      return;
    }
    if (attachment.kind !== "document") {
      await telegram.sendText(chatId, copy.attachment.media(), {
        markdown: false,
      });
      return;
    }
    if (!isTextLikeFile(attachment.mimeType, attachment.fileName)) {
      // A PDF, a Word file or a picture sent as a document is read by the router: it extracts PDF
      // and DOCX text itself and reads images with a vision model. So the file is registered
      // against the message and handed over as an id, the same road the app's own uploads take.
      const readable = readableAttachmentKind(
        attachment.mimeType,
        attachment.fileName,
      );
      if (readable) {
        const download = await telegram.downloadFile(attachment.fileId);
        if (!download.ok) {
          log(`telegram: document download failed: ${download.error}`);
          await telegram.sendText(chatId, copy.attachment.fileFailed(), {
            markdown: false,
          });
          return;
        }
        const caption = (update.text ?? "").trim();
        await withTyping(
          chatId,
          () =>
            answer(
              link,
              chatId,
              update.telegramUserId as number,
              caption ||
                (readable.resourceType === "image"
                  ? PHOTO_ONLY_MESSAGE
                  : readable.resourceType === "video"
                  ? VIDEO_ONLY_MESSAGE
                  : FILE_ONLY_MESSAGE),
              {
                replyToMessageId: update.messageId ?? undefined,
                attachment: {
                  bytes: download.file.bytes,
                  mimeType: readable.mimeType,
                  filename: attachment.fileName ?? readable.fallbackName,
                  resourceType: readable.resourceType,
                },
              },
            ),
        );
        return;
      }
      await telegram.sendText(chatId, copy.attachment.unreadable(), {
        markdown: false,
      });
      return;
    }
    const described = await describeAttachment(attachment);
    if (!described) {
      await telegram.sendText(chatId, copy.attachment.unreadable(), {
        markdown: false,
      });
      return;
    }
    const message = update.text ? `${update.text}\n\n${described}` : described;
    await withTyping(
      chatId,
      () => answer(link, chatId, update.telegramUserId as number, message),
    );
  }

  async function handleUpdate(update: ParsedUpdate): Promise<void> {
    const chatId = update.chatId;
    const telegramUserId = update.telegramUserId;
    if (!chatId || !telegramUserId) return;

    const link = await store.getLink(telegramUserId);
    if (update.command) {
      await handleCommand(update, link);
      return;
    }
    if (!link) {
      // The one thing this channel must never do: answer a stranger as if they
      // were the account holder. An invite is the exception, because it is the
      // door they were given.
      if (await answerInvite(chatId, update.text ?? "")) return;
      await telegram.sendText(chatId, copy.refusal(), { markdown: false });
      return;
    }
    if (!update.attachment) {
      const intent = inviteIntent(update.text ?? "");
      if (intent && await answerInviteQuestion(chatId, link, intent)) return;
    }
    if (update.attachment) {
      await handleAttachment(update, link);
      return;
    }
    if (update.text) {
      await withTyping(
        chatId,
        () => answer(link, chatId, telegramUserId, update.text as string),
      );
    }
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

  function redirect(url: string): Response {
    return new Response(null, { status: 302, headers: { Location: url } });
  }

  /** Sends a chat message without making the caller wait on Telegram. */
  function tellLater(chatId: number, text: string): void {
    background(
      telegram
        .sendText(chatId, text, { markdown: false })
        .then(() => {})
        .catch((error) =>
          log(`telegram: could not send a message: ${(error as Error).message}`)
        ),
    );
  }

  /**
   * Nothing on this domain is a page. The functions domain answers every
   * response as text/plain with nosniff, so HTML served from here reaches a
   * browser as source code. A link opened by hand therefore just goes back to
   * the bot; the linking itself happens on a button tap inside Telegram.
   */
  async function renderLink(request: Request): Promise<Response> {
    return redirect(telegramBotUrl(config.botUsername));
  }

  /**
   * The linking tap. Telegram delivers a callback_query only from the chat the
   * button was posted in, and forwards drop inline keyboards, so a tap proves
   * the chat asking is the chat that received the button. That is the whole
   * security model: no browser, no sign-in, no secret to copy.
   */
  /**
   * A callback_query, which is all that is left of the old one-tap link button.
   *
   * That button bound the account in the owner's vault to whichever chat tapped
   * it, which made it an account-takeover path once signup became invite-only:
   * a stranger could send /link, tap, and be the account holder. So the button
   * is gone and the tap binds nothing. Telegram gets an answer so the spinner
   * stops, and that is the whole response.
   */
  async function handleCallback(update: ParsedUpdate): Promise<void> {
    const callbackQueryId = update.callbackQueryId;
    if (!callbackQueryId) return;
    const data = update.callbackData ?? "";
    if (data.startsWith(APPROVE_PREFIX) || data.startsWith(CANCEL_PREFIX)) {
      await handleApprovalTap(update, callbackQueryId, data);
      return;
    }
    log(
      `telegram: ignored a callback_query from chat ${update.chatId}: the link button no longer exists`,
    );
    await telegram.answerCallbackQuery(callbackQueryId, copy.staleButton());
  }

  /**
   * A tap on an approval.
   *
   * The button carries the request id of the turn that asked, and the words that turn covered are
   * found in the conversation itself, so nothing has to be stored to make a tap work. A tap is the
   * owner's approval only because the chat is his own linked account: an unlinked chat is refused,
   * and a request whose words are no longer in the thread is treated as expired rather than guessed.
   */
  async function handleApprovalTap(
    update: ParsedUpdate,
    callbackQueryId: string,
    data: string,
  ): Promise<void> {
    const approve = data.startsWith(APPROVE_PREFIX);
    const requestId = data.slice(APPROVE_PREFIX.length).trim();
    const chatId = update.chatId ?? 0;
    const telegramUserId = update.telegramUserId ?? 0;
    const messageId = update.messageId;
    const link = await store.getLink(telegramUserId);
    if (!link) {
      await telegram.answerCallbackQuery(callbackQueryId, copy.refusal());
      return;
    }
    const conversationId = await store.getConversationId(chatId);
    const history = conversationId
      ? await store.recentMessages(conversationId, MAX_HISTORY_MESSAGES)
      : [];
    const covered = history.find((row) => row.id === requestId && row.role === "user");
    if (!covered) {
      log(`telegram: approval ${requestId} in chat ${chatId} is no longer in the thread`);
      await telegram.answerCallbackQuery(callbackQueryId, copy.approval.expiredToast());
      if (messageId) {
        await editQuietly(chatId, messageId, copy.approval.expiredText());
      }
      return;
    }
    if (!approve) {
      await telegram.answerCallbackQuery(callbackQueryId, copy.approval.cancelledToast());
      if (messageId) {
        await editQuietly(chatId, messageId, copy.approval.cancelledText());
      }
      return;
    }
    await telegram.answerCallbackQuery(callbackQueryId, copy.approval.approvedToast());
    if (messageId) {
      await editQuietly(chatId, messageId, copy.approval.approvedText());
    }
    await withTyping(chatId, async () =>
      answer(link, chatId, telegramUserId, covered.content, {
        replyToMessageId: messageId ?? undefined,
        approval: {
          requestId,
          originalText: covered.content,
          tapRequestId: await requestIdForCallback(callbackQueryId),
        },
      }));
  }

  /** Edits the button message in place. A message Telegram will not edit is not worth a failure. */
  async function editQuietly(
    chatId: number,
    messageId: number,
    text: string,
  ): Promise<void> {
    try {
      await telegram.editMessageText(chatId, messageId, text);
    } catch (error) {
      log(`telegram: could not edit message ${messageId}: ${(error as Error).message}`);
    }
  }

  /**
   * POST /handoff/mint  The signed-in app asks for a code to open in Telegram.
   *
   * The caller authenticates with the Supabase access token it already holds,
   * so the app needs nothing new from the user and no secret ever crosses the
   * chat. The response carries the code, the t.me link that spends it, and when
   * it dies.
   */
  async function mintHandoff(request: Request): Promise<Response> {
    const header = request.headers.get("authorization") ?? "";
    const token = header.toLowerCase().startsWith("bearer ")
      ? header.slice(7).trim()
      : "";
    if (!token) return corsJson({ ok: false, error: "missing_token" }, 401);
    const user = await verifySession(token);
    if (!user) return corsJson({ ok: false, error: "invalid_token" }, 401);

    const since = new Date(now() - config.handoffWindowMinutes * 60_000)
      .toISOString();
    const recent = await store.countHandoffCodesSince(user.userId, since);
    if (recent >= config.maxHandoffCodesPerWindow) {
      return corsJson(
        {
          ok: false,
          error: "rate_limited",
          retry_after_minutes: config.handoffWindowMinutes,
        },
        429,
      );
    }

    const issued = await store.issueHandoffCode(
      user.userId,
      user.email,
      config.handoffTtlMinutes,
    );
    log(`telegram: minted a handoff code for account ${user.userId}`);
    return corsJson({
      ok: true,
      code: issued.code,
      url: `${telegramBotUrl(config.botUsername)}?start=${
        encodeURIComponent(issued.code)
      }`,
      expires_at: issued.expiresAt,
      expires_in_seconds: config.handoffTtlMinutes * 60,
    });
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
    if (update.kind === "unsupported") {
      log(`telegram: ignoring update ${update.updateId}: ${update.reason}`);
      return json({ ok: true, ignored: update.reason });
    }

    const chatId = update.chatId ?? 0;
    if (update.kind === "callback_query") {
      background(enqueue(chatId, () => handleCallback(update)));
      return json({ ok: true });
    }
    background(enqueue(chatId, () => handleUpdate(update)));
    return json({ ok: true });
  }

  return async function handler(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = routePath(url.pathname);
    const method = request.method.toUpperCase();

    if (method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    if (method === "GET" && (path === "/" || path === "/health")) {
      return json({
        ok: true,
        service: "telegram-webhook",
        configured: status.configured,
        reason: status.reason,
        checks: readiness(config),
        limits: {
          message_chars: 4096,
          chat_messages_per_second: 1,
          file_in_mb: 20,
          file_out_mb: 50,
        },
      });
    }
    if (method === "GET" && path === "/link") return await renderLink(request);
    if (method === "POST" && path === "/handoff/mint") {
      return await mintHandoff(request);
    }
    if (method === "GET" && path === "/link/callback") {
      // Links minted before the button existed land here; nothing to do but go
      // back to the bot, where /link now hands out a button instead.
      return redirect(telegramBotUrl(config.botUsername));
    }
    if (method === "POST" && (path === "/" || path === "/webhook")) {
      return await handleWebhook(request);
    }
    return json({ ok: false, error: "not found" }, 404);
  };
}

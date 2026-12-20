/**
 * The one call that makes this bot the same agent as the web app.
 *
 * The request body below is the body `chat-service.sendMessage` sends from the
 * app, field for field, with `stream: false` because a chat message is delivered
 * whole rather than token by token. That is deliberate: the same router, the
 * same routing mode, the same model chain, the same conversation rows, the same
 * memory and skills. If this file ever grows its own prompt, its own model list
 * or its own tool loop, the bot has stopped being the same agent.
 */

import type { ChannelConfig } from "./config.ts";
import type { SessionProvider } from "./session.ts";
import type { ChatMessageRow } from "./store.ts";
import type { FetchLike } from "./telegram_api.ts";
import { askMinimalChat, MINIMAL_CHAT_FAILURE_SENTENCE, type MinimalChatWorkDoor } from "./minimal_chat.ts";
import { documentRest } from "../_shared/document_store.ts";
import { CHAT_WORK_JOB_TYPE, CHAT_WORK_PRIORITY, chatWorkIdempotencyKey, wakeChatWorker } from "../_shared/chat_work.ts";
import { documentEnvelope, documentFactLine } from "../_shared/document_store.ts";

export type AgentFailureCode =
  | "auth"
  | "account"
  | "conversation"
  | "busy"
  | "too_long"
  | "maintenance"
  | "model"
  | "network"
  | "no_message"
  | "unknown";

/**
 * A write the router stopped, as the chat needs it: what it is, the preview he will read, and the id
 * and text the approval is bound to. Nothing else travels - the payload itself is read back from the
 * request row when he presses, so the card cannot carry a value he did not see.
 */
export interface ConnectorApprovalEnvelope {
  tool: string;
  preview: Record<string, unknown> | null;
  request_id: string;
  original_text: string;
}

export type AgentAnswer =
  | {
    ok: true;
    text: string;
    model: string | null;
    /**
     * The answer came from the one-call path in minimal_chat.ts rather than the router. It is
     * the model's own words, so the door does not run the reply guards over it: the owner's
     * instruction for that path is the persona and nothing else.
     */
    minimal?: boolean;
    approval?: ConnectorApprovalEnvelope | null;
    /**
     * The router's own statement about the write this turn carried: "executed" only when a tool step
     * completed, "not_executed" or "unavailable_or_unverified" otherwise, null when the turn was not
     * a connector turn or when the router did not say. The approval card reads this, because "the
     * call came back" is true of a refusal too.
     */
    connectorStatus?: string | null;
  }
  | {
    ok: false;
    code: AgentFailureCode;
    /** The failure as the router names it, when it named one. It decides the words, not the status. */
    routerCode: string | null;
    /** The sentence the router already wrote for the person, when it sent one. */
    sentence?: string;
    /**
     * Text that had already reached us when the stream broke. It is kept so the person is not left
     * with half a sentence that looks finished: the handler shows it with the failure sentence
     * under it, which says plainly that the answer did not complete.
     */
    partial?: string;
    detail: string;
    retryable: boolean;
  };

/**
 * What he sent with the message.
 *
 * A picture travels as a data URL, not as a Telegram file link: the file link carries the bot token,
 * and a token in a provider's request body is a secret spent on a third party. A file travels as the
 * text that was already extracted from it, because that is what the router path puts in the message
 * today and the two paths must not disagree about what the model reads.
 */
export type AgentMedia =
  | { kind: "photo"; dataUrl: string; mimeType: string }
  | {
    kind: "document";
    name: string;
    /** What was read from it, which is empty for a scan or a file that would not open. */
    text: string;
    /** How many characters the file's text really has, when more was read than the turn carries. */
    textTotalChars?: number | null;
    /** Why there is no text, when there is none: the reader's own verdict, never a sentence. */
    reason?: string | null;
    /** Where the whole file is kept, so a later job can read it. Null when it was not kept. */
    documentId?: string | null;
    /** The file's size on the wire, which is a fact about the file and not about its text. */
    bytes?: number | null;
    /** Pages, when the format has them. Null for a text file, which has none to count. */
    pages?: number | null;
    /** True when only the front of the file was kept, so the model can say so. */
    truncated?: boolean;
    /** How many pages were actually read, when the read stopped before the last page. */
    pagesRead?: number | null;
    /** One sample per position in the file, each with the page it came from. */
    samples?: ReadonlyArray<{ page: number; text: string }>;
    /** The Telegram file id, so the summary job can read the whole file. */
    fileId?: string | null;
  };

export interface AgentInput {
  userId: string;
  userEmail: string | null;
  conversationId: string | null;
  /**
   * Whether the conversation this turn answers in is a test conversation.
   *
   * The router path reads `suly_conversations.is_test` itself; the direct door resolved only the id,
   * so a decision made per turn on this path could not see the flag the other path sees. Read with
   * the conversation, not instead of it. Absent means false: a turn is a person's until a row says
   * otherwise.
   */
  conversationIsTest?: boolean;
  userMessageId: string | null;
  history: ChatMessageRow[];
  message: string;
  /**
   * A picture he sent, or a file whose text was read, when this turn carried one.
   *
   * The direct path puts it in the request itself. The router path appends a document's text to the
   * message exactly as it always did, so nothing it sees changes.
   */
  media?: AgentMedia | null;
  /**
   * The offer the previous turn made, when the conversation holds one: her last answer, verbatim.
   *
   * It travels with the turn so the direct path can ask the model whether this message takes the
   * offer. Without it the offer is only words in the history that nothing reads.
   */
  offer?: { words: string } | null;
  /**
   * Opens the work when he accepts it. A database write, not a tool call: the channel owns it, and the
   * direct path calls it the moment the model says this turn takes the offer.
   */
  onOfferAccepted?: () => Promise<boolean>;
  /**
   * The newest document kept in this conversation, when there is one.
   *
   * A turn with no attachment is not a turn without a file: the book is in the conversation, and the
   * router path must be told its handle or the work it opens is composed as if the file were missing.
   */
  conversationDocument?: { id: string; name: string } | null;
  /**
   * How this turn is allowed to run. «ابعتيلي صوت» is a request for a voice, not a task, so it is
   * answered on the chat path: the tool router never sees it, and a turn that would have ended in
   * "no tool ran" ends in words that can be spoken instead.
   */
  executionMode?: "chat" | "agent";
  /**
   * This turn arrived by voice, or in the voice mode.
   *
   * The words are unchanged; the flag only tells the router how to read them (he is talking, not
   * filing a request) and that the answer will be spoken.
   */
  voiceTurn?: boolean;
  /**
   * Which prompt path this turn runs on, when the account has been switched.
   *
   * Absent means the current path. The webhook reads it from the account's row and only ever sends
   * "pruned" when that row says so; anything else leaves the key off the body entirely, so a router
   * that does not know the field yet is sent exactly what it was sent before.
   */
  promptMode?: "pruned" | null;
  /**
   * A write he has already been shown and pressed yes on. The router binds this to the exact request
   * id and the exact text, and consumes it once in Postgres; the chat never rebuilds the payload.
   */
  approval?: {
    requestId: string;
    originalText: string;
    payload?: Record<string, unknown> | null;
    objectRef?: string | null;
  } | null;
}

export interface AgentDeps {
  config: ChannelConfig;
  session: SessionProvider;
  /** Required: a turn that falls through to the global fetch is a turn whose test verdict depends on
   * the network. The handler passes its own. */
  fetchImpl: FetchLike;
  timeoutMs?: number;
  now?: () => number;
  /**
   * The account's zone, when the caller knows it.
   *
   * The loop is handed the date of the turn, and a date is only a date in a zone: 22:30 UTC is
   * already the next day in Cairo. A caller that does not name one gets the product default rather
   * than a guess about where he is.
   */
  timezone?: string;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Same rule the app uses: the user message id is the request id, so a retry replays. */
/**
 * The router's verdict on the write, as a value the card can branch on.
 *
 * Only a string counts. A missing or unreadable value stays null, which the card shows as unknown
 * rather than as a success.
 */
function readConnectorStatus(payload: unknown): string | null {
  const value = (payload as { connector_status?: unknown } | null)?.connector_status;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** The honest failure a plain chat turn ends in when the direct call does not answer. */
export function minimalChatFailure(): AgentAnswer {
  return {
    ok: false,
    code: "model",
    routerCode: "minimal_chat_failed",
    sentence: MINIMAL_CHAT_FAILURE_SENTENCE,
    detail: "the direct chat call did not answer",
    retryable: true,
  };
}

export function requestIdFor(userMessageId: string | null): string {
  return userMessageId && UUID_PATTERN.test(userMessageId)
    ? userMessageId
    : crypto.randomUUID();
}

/**
 * What he reads when a picture could not be looked at on this turn.
 *
 * It is the sentence the channel already sent for every photo before the direct path could look at
 * one, kept in the same spirit: a picture nobody looked at is not a picture she may describe.
 */
export function photoUnreadable(): AgentAnswer {
  return {
    ok: true,
    text: "مش قادرة أبص على الصورة دلوقتي. ابعتلي الصورة تاني بعد شوية أو اكتب لي اللي فيها.",
    model: null,
    minimal: true,
  };
}

/**
 * The message the router reads.
 *
 * A file's text goes into the message exactly as it did before this field existed: `[محتوى الملف: name]`
 * and the text under it. The direct path takes the same text from `media` instead, so moving a turn
 * onto that path changes nothing the router sees on the turns that still come to it.
 */
export function routerMessage(input: AgentInput): string {
  if (!input.media && input.conversationDocument) {
    // His words, plus the fact that the file is here. The handle is what the router's own document
    // lookup reads, so the objective it composes knows the book exists instead of asking for it.
    const ref = `[ملف «${input.conversationDocument.name}» موجود في المحادثة — solina-doc:${input.conversationDocument.id}]`;
    return input.message.trim() ? `${input.message}\n\n${ref}` : ref;
  }
  if (input.media?.kind === "document") {
    const text = input.media.text.trim();
    // A file with no text travels as its facts, never as an empty envelope: an empty envelope is a
    // file the router writes down as nothing, and the model then answers about a file it never saw.
    const body = text
      ? documentEnvelope(input.media.name, input.media.text, input.media.textTotalChars ?? null)
      : documentFactLine(input.media.name, input.media.reason);
    return input.message.trim() ? `${input.message}\n\n${body}` : body;
  }
  return input.message;
}

export function buildAgentBody(input: AgentInput): Record<string, unknown> {
  return {
    conversation_id: input.conversationId,
    user_message_id: input.userMessageId,
    request_id: requestIdFor(input.userMessageId),
    messages: [...input.history, { role: "user", content: routerMessage(input) }],
    routing_mode: "auto",
    model_profile_key: "auto",
    execution_mode: input.executionMode ?? "auto",
    ...(input.promptMode === "pruned" ? { prompt_mode: "pruned" } : {}),
    ...(input.voiceTurn ? { voice_turn: true } : {}),
    // This channel has no agent-mode card, so the router must not be told to emit one.
    surface: "telegram",
    stream: false,
    ...(input.approval
      ? {
        connector_approval_request_id: input.approval.requestId,
        connector_approval_original_text: input.approval.originalText,
        ...(input.approval.payload ? { connector_approval_payload: input.approval.payload } : {}),
        ...(input.approval.objectRef ? {
          connector_approval_object: input.approval.objectRef,
          connector_confirm_object: input.approval.objectRef,
        } : {}),
      }
      : {}),
  };
}

function failureForStatus(
  status: number,
  error: string,
): { code: AgentFailureCode; retryable: boolean } {
  if (status === 401) return { code: "auth", retryable: true };
  if (status === 403) return { code: "account", retryable: false };
  if (status === 404) return { code: "conversation", retryable: true };
  if (status === 409) return { code: "busy", retryable: true };
  if (status === 410) return { code: "busy", retryable: true };
  if (status === 413) return { code: "too_long", retryable: false };
  if (status === 429) return { code: "busy", retryable: true };
  if (status === 503) return { code: "maintenance", retryable: true };
  if (status >= 500) {
    return {
      code: /model|stream|provider/i.test(error) ? "model" : "unknown",
      retryable: true,
    };
  }
  return { code: "unknown", retryable: false };
}

interface RouterPayload {
  response?: { choices?: { message?: { content?: unknown } }[] };
  error?: unknown;
  code?: unknown;
  agent_status?: unknown;
  model_identifier?: unknown;
  /** Present only when a write was stopped for confirmation. */
  approval?: unknown;
}

/** The envelope, when the payload carries a usable one. Anything malformed is treated as absent. */
function readApproval(payload: RouterPayload): ConnectorApprovalEnvelope | null {
  const raw = payload.approval;
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const requestId = typeof record.request_id === "string" ? record.request_id : "";
  const originalText = typeof record.original_text === "string" ? record.original_text : "";
  const tool = typeof record.tool === "string" ? record.tool : "connected_app.write";
  if (!/^[0-9a-f-]{36}$/i.test(requestId) || !originalText.trim()) return null;
  const preview = record.preview && typeof record.preview === "object" && !Array.isArray(record.preview)
    ? record.preview as Record<string, unknown>
    : null;
  return { tool, preview, request_id: requestId, original_text: originalText };
}

/**
 * A turn with no inbound message row.
 *
 * The handler stores his message before the turn starts, so this should be unreachable from the
 * update door - which is exactly why it is checked: a door that forgets the row used to reach the
 * model and deliver an answer to a question nobody asked.
 */
function noInboundMessage(): AgentAnswer {
  return {
    ok: false,
    code: "no_message",
    routerCode: null,
    detail: "no inbound message row for this turn",
    retryable: false,
  };
}

/**
 * The work door this surface opens.
 *
 * Starting work is a row, not a tool call, and the channel already holds the client that writes one:
 * the same documentRest the document-summary job uses, the same job type the worker already claims,
 * and the same idempotency key the router's own handoff uses, so one message can never open two jobs.
 * A turn the classifier keeps on this path can still turn out to need work - «فيه إيه جديد في الميل؟»
 * is a question, and the answer to it is a read - and the model is the one that says so.
 */
function telegramWorkDoor(deps: AgentDeps): MinimalChatWorkDoor {
  if (typeof deps.fetchImpl !== "function") {
    throw new Error("telegramWorkDoor needs an injected fetchImpl: a hand-off must never read over the live network");
  }
  const fetchImpl = deps.fetchImpl;
  return {
    async handOff(input) {
      if (!input.order.objective.trim()) return { enqueued: false, reason: "empty_objective" };
      const key = chatWorkIdempotencyKey(input.userMessageId ?? crypto.randomUUID());
      try {
        await documentRest(deps.config.supabaseUrl, deps.config.serviceRoleKey, fetchImpl)
          .from("agent_task_jobs")
          .insert({
            user_id: input.userId,
            job_type: CHAT_WORK_JOB_TYPE,
            priority: CHAT_WORK_PRIORITY,
            idempotency_key: key,
            payload: {
              conversation_id: input.conversationId,
              user_message_id: input.userMessageId,
              channel: "telegram",
              objective: input.order.objective,
              expected_seconds: input.order.expectedSeconds,
              requested_at: new Date().toISOString(),
            },
          });
      } catch {
        // The reply he already read is not taken back because the queue was unavailable.
        return { enqueued: false, reason: "enqueue_failed" };
      }
      const woke = await wakeChatWorker({
        supabaseUrl: deps.config.supabaseUrl,
        userJwt: deps.config.serviceRoleKey,
        fetchImpl: fetchImpl as typeof fetch,
      }).catch(() => false);
      // A failed wake costs latency, not the work: the scheduler tick claims the job either way.
      return { enqueued: true, reason: woke ? undefined : "wake_failed" };
    },
  };
}

export async function askAgent(
  deps: AgentDeps,
  input: AgentInput,
): Promise<AgentAnswer> {
  // A plain conversational turn is answered by one model call before any of the machinery
  // below runs. Null means the turn was not plain chat, or that call failed: both leave this
  // function doing exactly what it did before.
  // No inbound message row, no model call. A turn with nothing to answer is not a turn: on 15 Dec a
  // reply was delivered at 18:29 with no message from him behind it, and nothing in the path asked
  // whether there was anything to answer.
  //
  // This sits at the chat door and not inside askMinimalChat, because a task brief and a mail summary
  // reach that same function with no message row and they are not answering anybody: they are work
  // the account asked for. The door that must never speak without a message is this one.
  if (!input.userMessageId) return noInboundMessage();
  const minimal = await askMinimalChat(deps, input, {
    surface: "telegram",
    // The work door 0007 adds and the offer the channel found, both passed through rather than
    // re-decided here: the direct path decides what to do with each.
    workDoor: telegramWorkDoor(deps),
    offer: input.offer ?? null,
    onOfferAccepted: input.onOfferAccepted,
  });
  if (minimal.kind === "answered") return minimal.answer;
  // A picture has no other path: the router cannot see one, and an answer written without looking is
  // the invented description this channel must never send. So a picture turn that did not reach the
  // provider says so in words instead of falling through to a blind answer.
  if (minimal.kind === "not_applicable" && input.media?.kind === "photo") return photoUnreadable();
  // His decision on 15 Dec: once the turn is the direct path's, it is the only path. A failure
  // is said out loud rather than handed to the router, which answered a two-word message in 24
  // seconds and in a different voice. A turn that never reached the provider falls through.
  if (minimal.kind === "failed") return minimalChatFailure();
  if (typeof deps.fetchImpl !== "function") {
    throw new Error("the telegram turn needs an injected fetchImpl: a turn must never read over the live network");
  }
  const fetchImpl = deps.fetchImpl;
  let session;
  try {
    session = await deps.session.forUser(input.userId, input.userEmail);
  } catch (error) {
    return {
      ok: false,
      code: "auth",
      routerCode: null,
      detail: (error as Error).message,
      retryable: true,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? 150_000);
  let response: Response;
  try {
    response = await fetchImpl(deps.config.agentUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        apikey: deps.config.anonKey,
        "Content-Type": "application/json",
        Accept: "application/json",
        // The router records which surface taught the account something. The memory
        // itself belongs to the account, so this only labels where it came from.
        "x-solina-surface": "telegram",
      },
      body: JSON.stringify(buildAgentBody(input)),
      signal: controller.signal,
    });
  } catch (cause) {
    clearTimeout(timer);
    const detail = cause instanceof Error ? cause.message : String(cause);
    return { ok: false, code: "network", routerCode: null, detail, retryable: true };
  }
  clearTimeout(timer);

  let payload: RouterPayload = {};
  try {
    payload = (await response.json()) as RouterPayload;
  } catch {
    payload = {};
  }

  const content = payload.response?.choices?.[0]?.message?.content;
  if (response.ok && typeof content === "string" && content.trim().length > 0) {
    const model = typeof payload.model_identifier === "string"
      ? payload.model_identifier
      : null;
    const approval = readApproval(payload);
    return {
      ok: true,
      text: content,
      model,
      ...(readConnectorStatus(payload) ? { connectorStatus: readConnectorStatus(payload)! } : {}),
      ...(approval ? { approval } : {}),
    };
  }

  const errorText = typeof payload.error === "string" ? payload.error : "";
  if (response.ok && payload.agent_status === "cancelled") {
    return {
      ok: false,
      code: "busy",
      routerCode: "client_cancelled",
      detail: "agent reported a cancelled run",
      retryable: true,
    };
  }
  const { code, retryable } = failureForStatus(response.status, errorText);
  const routerCode = typeof payload.code === "string" && payload.code.trim()
    ? payload.code.trim()
    : null;
  return {
    ok: false,
    code,
    routerCode,
    detail: `router ${response.status}: ${errorText || "no answer text"}`,
    retryable,
  };
}

/**
 * The same ask, read as it is written.
 *
 * The router answers a streamed request in pieces: one frame per stretch of text as the
 * model produces it, then a closing frame. Nothing about the request changes except
 * `stream`, so the same router, model chain, tools and rows are used - what changes is that
 * the person reads the first line while the rest is still being written instead of watching
 * a typing hint for the whole turn.
 *
 * A frame the reader cannot parse is not an answer, so it is skipped rather than guessed at.
 * If the answer never arrives and the router sent a sentence instead, that sentence is the
 * one the person reads.
 */
export interface AgentStreamHandlers {
  /** The whole answer so far, each time new text lands. */
  onText?: (textSoFar: string) => void;
}

/** A repaint this long is the router sending words it already sent, not new words. */
const REPEATED_CHUNK_MIN = 12;

/**
 * True when a chunk is a repaint of the answer's own tail.
 *
 * He read one phrase twice inside a single answer. The router can send a sentence again after it
 * has already sent it, and appending it a second time doubles it in the chat. A chunk long enough
 * to be a phrase rather than a word, that the accumulated answer already ends with, is the same
 * words arriving again, so it is dropped instead of appended.
 */
export function isRepeatedChunk(accumulated: string, chunk: string): boolean {
  return chunk.length >= REPEATED_CHUNK_MIN && accumulated.endsWith(chunk);
}

interface StreamFrame {
  chunk?: unknown;
  done?: unknown;
  error?: unknown;
  code?: unknown;
  model?: unknown;
  /** Carried on the stream's closing frame, in the same envelope as the rest of the turn's record. */
  connector_status?: unknown;
  /** The router's own envelope, carried on every frame; present when a write was stopped. */
  approval?: unknown;
}

export async function askAgentStream(
  deps: AgentDeps,
  input: AgentInput,
  handlers: AgentStreamHandlers = {},
): Promise<AgentAnswer> {
  // The same one-call path askAgent uses: a plain conversational turn is answered whole,
  // before the stream is opened. Null means it did not apply or did not answer, and the
  // stream below then runs exactly as it did before.
  // The same rule as askAgent, before the direct path or the router can be asked.
  if (!input.userMessageId) return noInboundMessage();
  const minimal = await askMinimalChat(deps, input, {
    surface: "telegram",
    // The work door 0007 adds and the offer the channel found, both passed through rather than
    // re-decided here: the direct path decides what to do with each.
    workDoor: telegramWorkDoor(deps),
    offer: input.offer ?? null,
    onOfferAccepted: input.onOfferAccepted,
  });
  if (minimal.kind === "answered") {
    handlers.onText?.(minimal.answer.ok ? minimal.answer.text : "");
    return minimal.answer;
  }
  if (minimal.kind === "failed") return minimalChatFailure();
  // The same rule as askAgent: a picture the provider never saw is said in words, never answered blind.
  if (minimal.kind === "not_applicable" && input.media?.kind === "photo") {
    const answer = photoUnreadable();
    handlers.onText?.(answer.ok ? answer.text : "");
    return answer;
  }
  const fetchImpl = deps.fetchImpl ??
    ((url: string, init?: RequestInit) => fetch(url, init));
  let session;
  try {
    session = await deps.session.forUser(input.userId, input.userEmail);
  } catch (error) {
    return {
      ok: false,
      code: "auth",
      routerCode: null,
      detail: (error as Error).message,
      retryable: true,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? 150_000);
  let response: Response;
  try {
    response = await fetchImpl(deps.config.agentUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        apikey: deps.config.anonKey,
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        "x-solina-surface": "telegram",
      },
      body: JSON.stringify({ ...buildAgentBody(input), stream: true }),
      signal: controller.signal,
    });
  } catch (cause) {
    clearTimeout(timer);
    const detail = cause instanceof Error ? cause.message : String(cause);
    return { ok: false, code: "network", routerCode: null, detail, retryable: true };
  }
  clearTimeout(timer);

  const contentType = response.headers.get("content-type") ?? "";
  if (!response.ok || !contentType.includes("event-stream")) {
    // A refusal that never opened a stream reads exactly like the unstreamed path, and so
    // does a router that answers whole to a request that asked for pieces.
    const payload = (await response.json().catch(() => ({}))) as RouterPayload;
    const whole = payload.response?.choices?.[0]?.message?.content;
    if (response.ok && typeof whole === "string" && whole.trim().length > 0) {
      return {
        ok: true,
        text: whole,
        ...(readApproval(payload) ? { approval: readApproval(payload)! } : {}),
        ...(readConnectorStatus(payload) ? { connectorStatus: readConnectorStatus(payload)! } : {}),
        model: typeof payload.model_identifier === "string"
          ? payload.model_identifier
          : null,
      };
    }
    const errorText = typeof payload.error === "string" ? payload.error : "";
    const { code, retryable } = failureForStatus(response.status, errorText);
    return {
      ok: false,
      code,
      routerCode: typeof payload.code === "string" && payload.code.trim()
        ? payload.code.trim()
        : null,
      detail: `router ${response.status}: ${errorText || "no answer text"}`,
      retryable,
    };
  }

  const reader = response.body?.getReader();
  if (!reader) {
    return {
      ok: false,
      code: "network",
      routerCode: null,
      detail: "the router opened a stream with no body",
      retryable: true,
    };
  }

  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let model: string | null = null;
  let sentence: string | null = null;
  let errorCode: string | null = null;
  let finished = false;

  let approval: ConnectorApprovalEnvelope | null = null;
  let connectorStatus: string | null = null;
  const take = (frame: StreamFrame) => {
    if (typeof frame.chunk === "string" && frame.chunk.length > 0) {
      if (!isRepeatedChunk(text, frame.chunk)) {
        text += frame.chunk;
        handlers.onText?.(text);
      }
    }
    if (typeof frame.error === "string" && frame.error.trim().length > 0) {
      sentence = frame.error.trim();
      errorCode = typeof frame.code === "string" ? frame.code : null;
    }
    if (typeof frame.model === "string" && frame.model) model = frame.model;
    // A stopped write arrives inside the stream's own envelope, not in its text.
    if (frame.approval && typeof frame.approval === "object") {
      const envelope = readApproval({ approval: frame.approval });
      if (envelope) approval = envelope;
    }
    if (typeof frame.connector_status === "string" && frame.connector_status.trim()) {
      connectorStatus = frame.connector_status.trim();
    }
    if (frame.done === true) finished = true;
  };

  try {
    while (!finished) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let split = buffer.indexOf("\n\n");
      while (split >= 0) {
        const frame = buffer.slice(0, split);
        buffer = buffer.slice(split + 2);
        for (const line of frame.split("\n")) {
          const trimmed = line.trim();
          if (!trimmed.startsWith("data:")) continue;
          const payload = trimmed.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;
          try {
            take(JSON.parse(payload) as StreamFrame);
          } catch {
            // A frame this reader cannot read is not text to show.
          }
        }
        split = buffer.indexOf("\n\n");
      }
    }
  } catch (cause) {
    try {
      await reader.cancel();
    } catch {
      // already gone
    }
    const detail = cause instanceof Error ? cause.message : String(cause);
    // A break before any text is an ordinary failure. A break after text is a partial answer, and
    // it is reported as a failure carrying that text rather than as a finished answer - otherwise
    // the last thing the person sees is a sentence that stops mid-thought with nothing to say so.
    return {
      ok: false,
      code: "network",
      routerCode: null,
      detail,
      retryable: true,
      ...(text.trim().length === 0 ? {} : { partial: text }),
    };
  }

  if (sentence) {
    return {
      ok: false,
      code: "model",
      routerCode: errorCode,
      sentence,
      detail: sentence,
      retryable: true,
    };
  }
  if (text.trim().length === 0) {
    return {
      ok: false,
      code: "model",
      routerCode: null,
      detail: "the stream ended with no answer text",
      retryable: true,
    };
  }
  return {
    ok: true,
    text,
    model,
    ...(connectorStatus ? { connectorStatus } : {}),
    ...(approval ? { approval } : {}),
  };
}

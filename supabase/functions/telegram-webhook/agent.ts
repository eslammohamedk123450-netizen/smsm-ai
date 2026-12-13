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

export type AgentFailureCode =
  | "auth"
  | "account"
  | "conversation"
  | "busy"
  | "too_long"
  | "maintenance"
  | "model"
  | "network"
  | "unknown";

/**
 * A write the agent stopped before running, with everything a tap needs.
 *
 * The router builds this and binds it to one request id and the exact user text it covered. Sending
 * it back is the whole of an approval: the channel never composes or widens it.
 */
export interface AgentApproval {
  tool: string | null;
  preview: Record<string, unknown> | null;
  requestId: string;
  originalText: string;
}

export type AgentAnswer =
  | { ok: true; text: string; model: string | null; approval: AgentApproval | null }
  | { ok: false; code: AgentFailureCode; detail: string; retryable: boolean };

export interface AgentInput {
  userId: string;
  userEmail: string | null;
  conversationId: string | null;
  userMessageId: string | null;
  history: ChatMessageRow[];
  message: string;
  /**
   * Assets this message carries, already registered against this conversation and this user
   * message. The router verifies each id before it reads a byte, so a bad id is refused there.
   */
  mediaAssetIds?: string[];
  /**
   * The approval being sent back, when this turn is the tap on a preview.
   *
   * The request id travels as the request id, and the covered text travels as the covered text, so
   * the router's own binding check passes for exactly the thing he saw and nothing else.
   */
  approval?: {
    /** The id of the turn that asked for the approval. */
    requestId: string;
    /** The words that approval covers. */
    originalText: string;
    /**
     * This tap's own request id, derived from the callback so a re-delivered update is the same
     * request. Without it a retry would claim a second row and spend a second approval.
     */
    tapRequestId?: string;
  };
}

export interface AgentDeps {
  config: ChannelConfig;
  session: SessionProvider;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  now?: () => number;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Same rule the app uses: the user message id is the request id, so a retry replays. */
export function requestIdFor(userMessageId: string | null): string {
  return userMessageId && UUID_PATTERN.test(userMessageId)
    ? userMessageId
    : crypto.randomUUID();
}

/**
 * The request id for one tap, derived from the callback the tap arrived in.
 *
 * A webhook retry re-delivers the same callback, so it must be the same request: the router then
 * replays the first answer instead of claiming a new row and spending the approval again. A second,
 * genuine tap is a different callback and a different request, and the approval itself refuses it.
 */
export async function requestIdForCallback(callbackQueryId: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`tap:${callbackQueryId}`)),
  );
  digest[6] = (digest[6] & 0x0f) | 0x40;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = Array.from(digest.slice(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function buildAgentBody(input: AgentInput): Record<string, unknown> {
  const mediaAssetIds = (input.mediaAssetIds ?? []).filter((id) =>
    UUID_PATTERN.test(id)
  );
  const approvalRequestId = input.approval && UUID_PATTERN.test(input.approval.requestId)
    ? input.approval.requestId
    : null;
  return {
    conversation_id: input.conversationId,
    user_message_id: input.userMessageId,
    // A tap is its own request, so it claims its own row: the router consumes the approval against
    // the row that is running, and a finished row is never re-opened. Sending the earlier turn's id
    // back made the tap a replay of the question instead of an answer to it. The approval it spends
    // travels beside the id, by name, and the router reads what it covers from what that earlier turn
    // stored: nothing here composes or widens it.
    request_id: input.approval?.tapRequestId && UUID_PATTERN.test(input.approval.tapRequestId)
      ? input.approval.tapRequestId
      : requestIdFor(input.userMessageId),
    // Only the two fields the router accepts travel: a history row also carries its own id now, and
    // an id has no business in the request body.
    messages: [
      ...input.history.map((row) => ({ role: row.role, content: row.content })),
      { role: "user", content: input.message },
    ],
    routing_mode: "auto",
    model_profile_key: "auto",
    execution_mode: "auto",
    stream: false,
    // Only a real uuid travels: the router refuses the whole request on a malformed id, and a
    // file that failed to register must not turn the message into an error.
    ...(mediaAssetIds.length ? { media_asset_ids: mediaAssetIds.slice(0, 5) } : {}),
    ...(approvalRequestId
      ? {
        connector_approval_request_id: approvalRequestId,
        connector_approval_original_text: input.approval!.originalText,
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
  agent_status?: unknown;
  model_identifier?: unknown;
  approval?: unknown;
}

/**
 * The approval envelope, read from the router's own field and never from the words.
 *
 * It is trusted only when it names a request id and the exact text it covered, because those two are
 * what the router checks when the envelope comes back. Anything short of that is no approval.
 */
export function approvalFromPayload(payload: RouterPayload): AgentApproval | null {
  const raw = payload.approval;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const requestId = typeof record.request_id === "string" ? record.request_id.trim() : "";
  const originalText = typeof record.original_text === "string" ? record.original_text : "";
  if (!UUID_PATTERN.test(requestId) || originalText.trim().length === 0) return null;
  return {
    tool: typeof record.tool === "string" ? record.tool : null,
    preview: record.preview && typeof record.preview === "object" && !Array.isArray(record.preview)
      ? record.preview as Record<string, unknown>
      : null,
    requestId,
    originalText,
  };
}

export async function askAgent(
  deps: AgentDeps,
  input: AgentInput,
): Promise<AgentAnswer> {
  const fetchImpl = deps.fetchImpl ??
    ((url: string, init?: RequestInit) => fetch(url, init));
  let session;
  try {
    session = await deps.session.forUser(input.userId, input.userEmail);
  } catch (error) {
    return {
      ok: false,
      code: "auth",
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
      },
      body: JSON.stringify(buildAgentBody(input)),
      signal: controller.signal,
    });
  } catch (cause) {
    clearTimeout(timer);
    const detail = cause instanceof Error ? cause.message : String(cause);
    return { ok: false, code: "network", detail, retryable: true };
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
    return {
      ok: true,
      text: content,
      model,
      approval: approvalFromPayload(payload),
    };
  }

  const errorText = typeof payload.error === "string" ? payload.error : "";
  if (response.ok && payload.agent_status === "cancelled") {
    return {
      ok: false,
      code: "busy",
      detail: "agent reported a cancelled run",
      retryable: true,
    };
  }
  const { code, retryable } = failureForStatus(response.status, errorText);
  return {
    ok: false,
    code,
    detail: `router ${response.status}: ${errorText || "no answer text"}`,
    retryable,
  };
}

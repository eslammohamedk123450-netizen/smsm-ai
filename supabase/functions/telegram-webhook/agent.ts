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

export type AgentAnswer =
  | { ok: true; text: string; model: string | null }
  | {
    ok: false;
    code: AgentFailureCode;
    /** The failure as the router names it, when it named one. It decides the words, not the status. */
    routerCode: string | null;
    detail: string;
    retryable: boolean;
  };

export interface AgentInput {
  userId: string;
  userEmail: string | null;
  conversationId: string | null;
  userMessageId: string | null;
  history: ChatMessageRow[];
  message: string;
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

export function buildAgentBody(input: AgentInput): Record<string, unknown> {
  return {
    conversation_id: input.conversationId,
    user_message_id: input.userMessageId,
    request_id: requestIdFor(input.userMessageId),
    messages: [...input.history, { role: "user", content: input.message }],
    routing_mode: "auto",
    model_profile_key: "auto",
    execution_mode: "auto",
    stream: false,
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
    return { ok: true, text: content, model };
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

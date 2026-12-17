/**
 * The seam a surface that is not a chat door uses to reach the direct path.
 *
 * The owner's order on 15 Dec: everything moves off the old router path onto the direct one, one
 * item at a time, each measured, and the old path is deleted last. The direct path is the one in
 * `telegram-webhook/minimal_chat.ts` - one model, one key, the persona he approved - and this file
 * exists so a scheduled run or a company department reaches that same file instead of POSTing to
 * `ai-router`. It owns no prompt, no model and no key of its own: if it ever disagrees with the
 * chat door, the chat door is right.
 *
 * What it deliberately does not do is fall back on its own. A turn the direct path will not take
 * comes back as `not_this_path`, and the caller decides - because during the migration the caller
 * is the only place that knows whether an old path still exists for its surface, and a silent
 * fallback would be the router still running the work while the report says it moved.
 */

import { askMinimalChat } from "../telegram-webhook/minimal_chat.ts";
import type { AgentDeps, AgentInput } from "../telegram-webhook/agent.ts";
import type { ChannelConfig } from "../telegram-webhook/config.ts";
import type { FetchLike } from "../telegram-webhook/telegram_api.ts";
import type { ChatMessageRow } from "../telegram-webhook/store.ts";

export interface DirectTurnConfig {
  supabaseUrl: string;
  serviceRoleKey: string;
  /** A scripted fetch in tests; the real one in a function. */
  /** Required: the direct path builds an AgentDeps, and a turn may not fall through to the global
   * fetch. */
  fetchImpl: FetchLike;
}

export interface DirectTurnRequest {
  userId: string;
  conversationId: string | null;
  /** The words this surface wants answered: a task's brief, a department's ask, a mail summary. */
  message: string;
  history?: ChatMessageRow[];
  /**
   * Passed through untouched. `agent` means the turn is work, and the direct path decides for
   * itself whether it can take work yet; this file does not overrule that decision.
   */
  executionMode?: AgentInput["executionMode"];
  userMessageId?: string | null;
}

export type DirectTurnOutcome =
  /** The direct path answered. The text is the model's own words. */
  | { kind: "answered"; text: string }
  /** The turn was ours and the call did not answer. Nothing else will be tried here. */
  | { kind: "failed"; reason: string }
  /** The direct path does not take this turn: the caller keeps whatever old path it still has. */
  | { kind: "not_this_path" };

/**
 * The direct path needs a config object and a session provider by type, and reads only the URL and
 * the service key from the first - it opens no user session at all, which is the point of the path.
 * The stub says that out loud rather than pretending to be a session that works.
 */
function depsFor(config: DirectTurnConfig): AgentDeps {
  const channel = {
    botToken: null,
    webhookSecret: null,
    supabaseUrl: config.supabaseUrl,
    anonKey: "",
    serviceRoleKey: config.serviceRoleKey,
    telegramApiBase: "",
    agentUrl: "",
    publicBaseUrl: "",
    appUrl: "",
    linkRequestTtlMinutes: 0,
    maxLinkRequestsPerWindow: 0,
    linkRequestWindowMinutes: 0,
  } satisfies ChannelConfig;
  return {
    config: channel,
    session: {
      forUser: () => Promise.reject(new Error("the direct path opens no user session")),
    },
    fetchImpl: config.fetchImpl,
  };
}

/** One turn on the direct path, for a surface that is not a chat door. */
export async function runDirectTurn(
  config: DirectTurnConfig,
  request: DirectTurnRequest,
): Promise<DirectTurnOutcome> {
  const outcome = await askMinimalChat(depsFor(config), {
    userId: request.userId,
    userEmail: null,
    conversationId: request.conversationId,
    userMessageId: request.userMessageId ?? null,
    history: request.history ?? [],
    message: request.message,
    executionMode: request.executionMode,
  });
  if (outcome.kind === "answered") {
    return outcome.answer.ok
      ? { kind: "answered", text: outcome.answer.text }
      : { kind: "failed", reason: outcome.answer.code };
  }
  if (outcome.kind === "failed") {
    return { kind: "failed", reason: outcome.reason };
  }
  return { kind: "not_this_path" };
}

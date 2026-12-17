/**
 * The site door's chat: the same direct path Telegram uses, reached from /chat/.
 *
 * The owner's condition on 15 Dec was that nothing about her answer changes when the call comes
 * from the browser: same model, same approved persona, same twelve-message history, same
 * no-cap behaviour. So this function owns no prompt of its own - it calls the one in
 * telegram-webhook/minimal_chat.ts, which is the file the Telegram door calls too.
 *
 * A plain conversational turn is answered here. Anything else (a request for work, a link, a
 * command) is proxied to ai-router with the person's own token, exactly as the page did before,
 * so the site keeps every capability it had.
 */

import { askMinimalChat, MINIMAL_CHAT_FAILURE_SENTENCE, MINIMAL_CHAT_MODEL } from "../telegram-webhook/minimal_chat.ts";
import { SITE_NO_CONVERSATION_SENTENCE, turnHasNoConversation } from "./turn_guard.ts";
import type { AgentInput } from "../telegram-webhook/agent.ts";
import type { ChatMessageRow } from "../telegram-webhook/store.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const HISTORY_LIMIT = 12;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });
}

const url = Deno.env.get("SUPABASE_URL") ?? "";
const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const serviceHeaders = {
  apikey: service,
  Authorization: `Bearer ${service}`,
  "Content-Type": "application/json",
};

async function userIdFrom(token: string): Promise<string | null> {
  if (!token) return null;
  const response = await fetch(`${url}/auth/v1/user`, {
    headers: { apikey: anon, Authorization: `Bearer ${token}` },
  });
  if (!response.ok) return null;
  const user = (await response.json()) as { id?: string };
  return typeof user.id === "string" ? user.id : null;
}

async function historyFor(conversationId: string): Promise<ChatMessageRow[]> {
  const response = await fetch(
    `${url}/rest/v1/suly_messages?conversation_id=eq.${encodeURIComponent(conversationId)}&select=role,content,id&order=created_at.desc&limit=${HISTORY_LIMIT}`,
    { headers: serviceHeaders },
  );
  if (!response.ok) return [];
  const rows = (await response.json()) as ChatMessageRow[];
  return rows.reverse();
}

/**
 * A turn that dies after validation leaves a row.
 *
 * The site answered 500 with an empty database behind it: no request event, no message, nothing in the
 * model log, so nothing could say the turn had happened. That is the silent death the Telegram door was
 * cured of, from the other door. A row that says why beats no row, and a failure to write the row must
 * never become the failure the person sees.
 */
async function recordSiteTurnFailure(input: {
  userId: string;
  conversationId: string | null;
  requestId: string | null;
  reason: string;
  detail: string;
}): Promise<void> {
  try {
    await fetch(`${url}/rest/v1/suly_turn_failures`, {
      method: "POST",
      headers: serviceHeaders,
      body: JSON.stringify({
        user_id: input.userId,
        conversation_id: input.conversationId,
        request_id: input.requestId,
        step: "site_chat",
        reason: input.reason,
        detail: input.detail.slice(0, 500),
      }),
    });
  } catch {
    // The row is the diagnosis, not the answer: never let its failure replace the turn's.
  }
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (request.method !== "POST") return json({ error: "Method not allowed; use POST." }, 405);

  const token = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const userId = await userIdFrom(token);
  if (!userId) return json({ error: "unauthorized" }, 401);

  let body: {
    conversation_id?: string;
    request_id?: string;
    messages?: { role: string; content: string }[];
  };
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid json" }, 400);
  }
  const message = body.messages?.filter((m) => m.role === "user").at(-1)?.content ?? "";
  if (!message.trim()) return json({ error: "no message" }, 422);

  // A turn with no conversation is not a turn a person had: the page creates the account's
  // conversation before it sends, so anything arriving without one skipped that step. It is
  // refused here, before the direct answer and before the proxy, so no request reaches a model
  // unattributed and none is recorded without the conversation that makes it countable.
  if (turnHasNoConversation(body)) {
    return json({ error: SITE_NO_CONVERSATION_SENTENCE }, 400);
  }
  const conversationId = body.conversation_id as string;
  const input: AgentInput = {
    userId,
    userEmail: null,
    conversationId,
    userMessageId: body.request_id ?? null,
    history: conversationId ? await historyFor(conversationId) : [],
    message,
  };
  const deps = {
    config: {
      botToken: null,
      webhookSecret: null,
      supabaseUrl: url,
      anonKey: anon,
      serviceRoleKey: service,
      telegramApiBase: "https://api.telegram.org",
      agentUrl: `${url}/functions/v1/ai-router`,
      publicBaseUrl: "",
      appUrl: "",
      linkRequestTtlMinutes: 15,
      maxLinkRequestsPerWindow: 3,
      linkRequestWindowMinutes: 10,
    },
    session: { forUser: () => Promise.reject(new Error("not used")) },
    // The direct path requires an injected fetch and throws without one. This object is cast `as never`,
    // so the compiler never asked for it and nothing else would have: on 17 Dec every site turn answered
    // a bare 500 in two seconds because the turn threw before it could write a single row.
    fetchImpl: fetch,
  } as never;

  try {
    const outcome = await askMinimalChat(deps, input, {
      // Which surface this turn came from: the memory it reads and writes is labelled with it.
      surface: "site",
      // His own message, written before the turn. The site used to store only her replies, so a
      // reload lost his half of the conversation and the history she read was one-sided.
      beforeAnswer: async (turn) => {
        if (!turn.conversationId) return null;
        const response = await fetch(`${url}/rest/v1/suly_messages`, {
          method: "POST",
          headers: { ...serviceHeaders, Prefer: "return=representation" },
          body: JSON.stringify({
            conversation_id: turn.conversationId,
            user_id: userId,
            role: "user",
            content: turn.message,
            tokens_used: Math.ceil(turn.message.length / 4),
          }),
        });
        if (!response.ok) return null;
        const rows = (await response.json()) as { id?: string }[];
        return rows[0]?.id ? String(rows[0].id) : null;
      },
    });
    if (outcome.kind === "answered" && outcome.answer.ok) {
      return json({
        response: { choices: [{ message: { content: outcome.answer.text } }] },
        model_identifier: MINIMAL_CHAT_MODEL,
        minimal: true,
      });
    }
    if (outcome.kind === "failed") {
      // The same sentence the Telegram door gives: one honest line, not a quiet handover.
      return json({ response: { choices: [{ message: { content: MINIMAL_CHAT_FAILURE_SENTENCE } }] }, minimal: true });
    }

    // Not a plain chat turn: the site keeps the router, with the person's own token.
    const proxied = await fetch(`${url}/functions/v1/ai-router`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        apikey: anon,
        "x-solina-surface": "site",
      },
      body: JSON.stringify(body),
    });
    return new Response(await proxied.text(), {
      status: proxied.status,
      headers: { "Content-Type": "application/json", ...CORS },
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    await recordSiteTurnFailure({
      userId,
      conversationId: conversationId ?? null,
      requestId: input.userMessageId,
      reason: "unhandled_exception",
      detail,
    });
    return json({ error: MINIMAL_CHAT_FAILURE_SENTENCE, code: "site_turn_failed" }, 503);
  }
});

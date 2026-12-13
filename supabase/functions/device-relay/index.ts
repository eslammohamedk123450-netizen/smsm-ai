// POST /functions/v1/device-relay/... — the deployed half of «ربط الكمبيوتر».
//
// The routes, the approval rules and the pairing protocol live in ../_shared/device_bridge/core.mjs,
// which is the same file the local relay runs and the tests exercise. This file only supplies what
// differs in production:
//   * who the person is        — the signed-in account's JWT, verified here
//   * where rows live          — Postgres, through suly_device_* (see the migration)
//   * where the card is sent   — the account's linked Telegram chat
//
// Nothing about the protocol changes between the two, which is why a bridge built against the
// local relay works against this one without a code change: only SOLINA_RELAY differs.

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { handleCorsPreflight, corsHeadersForRequest } from "../_shared/cors.ts";
import { createRelay, telegramChat } from "../_shared/device_bridge/core.mjs";
import { PostgresStore } from "../_shared/device_bridge/store_postgres.ts";

const ALLOWED_METHODS = "GET, POST, OPTIONS";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const PUBLIC_URL = Deno.env.get("SOLINA_PUBLIC_URL") ?? "https://solina.suly.cloud";

const service = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });

/** The signed-in account behind this request, or null. The bridge itself never has one. */
async function identify(request: Request): Promise<{ user_id: string } | null> {
  const header = request.headers.get("authorization") ?? "";
  if (!header.toLowerCase().startsWith("bearer ")) return null;
  const token = header.slice(7).trim();
  if (!token) return null;
  const { data, error } = await service.auth.getUser(token);
  if (error || !data?.user?.id) return null;
  return { user_id: data.user.id };
}

/**
 * The chat the approval card lands in: the Telegram account this person already linked.
 * No link, no card — and then the job stays pending and expires, which is the safe direction.
 */
async function chatForUser(userId: string) {
  const { data } = await service
    .from("telegram_links")
    .select("telegram_user_id")
    .eq("user_id", userId)
    .is("revoked_at", null)
    .limit(1)
    .maybeSingle();
  const chatId = data?.telegram_user_id;
  if (!chatId || !BOT_TOKEN) {
    return {
      async askApproval() { return { delivered: false, via: "none" }; },
      async tell() { return { delivered: false, via: "none" }; },
    };
  }
  return telegramChat({ token: BOT_TOKEN, chatId: String(chatId) });
}

// One relay per isolate; the store is stateless, so this is safe across invocations.
const relay = createRelay({
  store: new PostgresStore(service as unknown as { from: any; rpc: any }),
  identify,
  // A card has to reach the right person, and the person depends on the device, which the
  // core resolves per job — so the adapter is chosen at call time.
  chat: {
    async askApproval(card: { user_id?: string; text: string; job_id: string }) {
      const userId = card.user_id ?? "";
      const chat = await chatForUser(userId);
      return chat.askApproval(card);
    },
    async tell(text: string, userId?: string) {
      const chat = await chatForUser(userId ?? "");
      return chat.tell(text);
    },
  },
  config: { publicUrl: PUBLIC_URL },
});

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return handleCorsPreflight(request, ALLOWED_METHODS);
  if (request.method === "GET" && new URL(request.url).pathname.endsWith("/v1/health")) {
    return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json" } });
  }
  try {
    const response = await relay.handle(request);
    const headers = new Headers(response.headers);
    for (const [key, value] of Object.entries(corsHeadersForRequest(request, "", ALLOWED_METHODS))) {
      headers.set(key, value);
    }
    return new Response(response.body, { status: response.status, headers });
  } catch (error) {
    console.error("device-relay failed", error);
    return new Response(JSON.stringify({ error: "internal", message: String((error as Error)?.message ?? error) }), {
      status: 500,
      headers: { "content-type": "application/json" },
    });
  }
});

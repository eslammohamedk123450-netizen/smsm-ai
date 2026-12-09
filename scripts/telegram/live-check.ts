/**
 * Live end-to-end check of the Telegram channel, without a bot token.
 *
 * It runs the real handler with a real Telegram update, calls the real
 * ai-router as a real signed-in user, and sends the answer through a local stand
 * -in for the Bot API that records every request it receives. So the transcript
 * below is what the bot would have put on the wire.
 *
 * What is real: the update shape, the handler, the linking gate, the router
 * request and the model answer, the splitting, the rate limiting, the Bot API
 * payloads.
 * What is local: the Bot API itself (no token yet) and the link/conversation
 * store (the migration is not applied, and the check must not write into
 * anyone's account).
 *
 *   SMSM_LIVE_USER_TOKEN=<a real access token> \
 *   SMSM_LIVE_USER_ID=<that user's id> \
 *   SMSM_LIVE_USER_EMAIL=<their email> \
 *   deno run -A scripts/telegram/live-check.ts
 */

import { readConfig } from "../../supabase/functions/telegram-webhook/config.ts";
import { createHandler } from "../../supabase/functions/telegram-webhook/handler.ts";
import { staticSessionProvider } from "../../supabase/functions/telegram-webhook/session.ts";
import type {
  ChatMessageRow,
  ConsumeResult,
  LinkRecord,
  TelegramStore,
} from "../../supabase/functions/telegram-webhook/store.ts";
import { TelegramClient } from "../../supabase/functions/telegram-webhook/telegram_api.ts";

const token = (Deno.env.get("SMSM_LIVE_USER_TOKEN") ?? "").trim();
const userId = (Deno.env.get("SMSM_LIVE_USER_ID") ?? "").trim();
const userEmail = (Deno.env.get("SMSM_LIVE_USER_EMAIL") ?? "").trim() || null;
const message = (Deno.env.get("SMSM_LIVE_MESSAGE") ?? "").trim() ||
  "عايز أتأكد إنك نفس الوكيل اللي في التطبيق: عرّفني بنفسك في 3 سطور، وقولي انت شغال على أنهي حساب.";
const supabaseUrl = (Deno.env.get("SMSM_LIVE_SUPABASE_URL") ??
  "https://razvryvazmqvvqkzetuo.supabase.co").trim();
const anonKey = (Deno.env.get("SMSM_LIVE_ANON_KEY") ??
  "sb_publishable_t5xrzZNN6Uj9zhhBLUYQVg_mj7qPjQL").trim();

if (!token || !userId) {
  console.error("SMSM_LIVE_USER_TOKEN and SMSM_LIVE_USER_ID are required.");
  Deno.exit(1);
}

const CHAT_ID = 555001;
const TELEGRAM_USER_ID = 777001;

/** A stand-in for api.telegram.org that remembers exactly what it was asked to do. */
interface RecordedCall {
  method: string;
  at: number;
  payload: Record<string, unknown>;
}

const calls: RecordedCall[] = [];
let messageId = 5000;
const botApi = Deno.serve(
  { hostname: "127.0.0.1", port: 0 },
  async (request) => {
    const url = new URL(request.url);
    const method = url.pathname.split("/").pop() ?? "";
    let payload: Record<string, unknown> = {};
    if (
      (request.headers.get("content-type") ?? "").includes("application/json")
    ) {
      payload = (await request.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
    }
    calls.push({ method, at: Date.now(), payload });
    if (method === "getFile") {
      return Response.json({
        ok: true,
        result: { file_path: "documents/live-check.txt", file_size: 12 },
      });
    }
    messageId += 1;
    return Response.json({
      ok: true,
      result: {
        message_id: messageId,
        chat: { id: CHAT_ID },
        date: Math.floor(Date.now() / 1000),
      },
    });
  },
);

/**
 * No conversations are created: this check must not write into the account, so
 * the router gets a one-off message (no conversation id, no stored message id)
 * and the answer is only shown here.
 */
const link: LinkRecord = {
  telegramUserId: TELEGRAM_USER_ID,
  userId,
  userEmail,
  telegramUsername: "smsm",
  telegramFirstName: "Samsam",
  linkedAt: new Date().toISOString(),
};

/** SMSM_LIVE_UNLINKED=1 shows the greeting a stranger sees, with no router call. */
const unlinked = (Deno.env.get("SMSM_LIVE_UNLINKED") ?? "") === "1";

const store = {
  getLink: () => Promise.resolve(unlinked ? null : link),
  saveLink: () => Promise.resolve(),
  deleteLink: () => Promise.resolve(),
  countLinkRequestsSince: () => Promise.resolve(0),
  issueLinkRequest: () =>
    Promise.resolve({
      secret: "0".repeat(64),
      expiresAt: new Date(Date.now() + 900_000).toISOString(),
    }),
  consumeLinkRequest: () =>
    Promise.resolve({ ok: false, reason: "unknown" } as ConsumeResult),
  getConversationId: () => Promise.resolve(null),
  setConversationId: () => Promise.resolve(),
  createConversation: () => Promise.resolve(null as unknown as string),
  saveUserMessage: () => Promise.resolve(null as unknown as string),
  recentMessages: () => Promise.resolve([] as ChatMessageRow[]),
} as unknown as TelegramStore;

const config = readConfig((key) => ({
  SUPABASE_URL: supabaseUrl,
  SUPABASE_ANON_KEY: anonKey,
  SUPABASE_SERVICE_ROLE_KEY: "unused-in-live-check",
  TELEGRAM_BOT_TOKEN: "111111:live-check-placeholder",
  TELEGRAM_WEBHOOK_SECRET: "live-check-secret",
  TELEGRAM_API_BASE: `http://127.0.0.1:${botApi.addr.port}`,
  TELEGRAM_AGENT_URL: `${supabaseUrl}/functions/v1/ai-router`,
  TELEGRAM_PUBLIC_BASE_URL: `${supabaseUrl}/functions/v1/telegram-webhook`,
}[key]));

const pending: Promise<void>[] = [];
const routerLog: string[] = [];
const handler = createHandler({
  config,
  store,
  telegram: new TelegramClient({
    apiBase: config.telegramApiBase,
    token: "111111:live-check-placeholder",
    logger: (line) => routerLog.push(line),
  }),
  session: staticSessionProvider(token, Date.now() + 3_600_000),
  fetchImpl: async (url, init) => {
    const started = Date.now();
    const response = await fetch(url, init);
    if (url.endsWith("/ai-router")) {
      const body = await response.clone().json().catch(() => ({})) as Record<
        string,
        unknown
      >;
      const model = typeof body.model_identifier === "string"
        ? body.model_identifier
        : typeof (body.response_metadata as Record<string, unknown> | undefined)
            ?.model_identifier === "string"
        ? String(
          (body.response_metadata as Record<string, unknown>).model_identifier,
        )
        : typeof (body.usage as Record<string, unknown> | undefined)?.model ===
            "string"
        ? String((body.usage as Record<string, unknown>).model)
        : "not reported";
      const answer = (body.response as
        | { choices?: { message?: { content?: string } }[] }
        | undefined)?.choices?.[0]?.message?.content ?? "";
      routerLog.push(
        `ai-router ${response.status} in ${Date.now() - started}ms`,
      );
      routerLog.push(`model: ${model}`);
      routerLog.push(`answer length: ${answer.length} chars`);
      routerLog.push(`payload keys: ${Object.keys(body).join(", ")}`);
    }
    return response;
  },
  logger: (line) => routerLog.push(line),
  background: (task) => {
    pending.push(task);
  },
});

const update = {
  update_id: 410000001,
  message: {
    message_id: 42,
    date: Math.floor(Date.now() / 1000),
    chat: {
      id: CHAT_ID,
      type: "private",
      first_name: "Samsam",
      username: "smsm",
    },
    from: {
      id: TELEGRAM_USER_ID,
      is_bot: false,
      first_name: "Samsam",
      username: "smsm",
      language_code: "ar",
    },
    text: message,
  },
};

console.log("── what Telegram sends ─────────────────────────────────────────");
console.log("POST /functions/v1/telegram-webhook");
console.log("X-Telegram-Bot-Api-Secret-Token: ****");
console.log(JSON.stringify(update, null, 2));

const started = Date.now();
const response = await handler(
  new Request(`${config.publicBaseUrl}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Telegram-Bot-Api-Secret-Token": config.webhookSecret ?? "",
    },
    body: JSON.stringify(update),
  }),
);
console.log(
  `\nwebhook answered ${response.status} in ${
    Date.now() - started
  }ms: ${await response.text()}`,
);

while (pending.length > 0) await Promise.all(pending.splice(0));

console.log(
  "\n── what the bot puts on the wire ───────────────────────────────",
);
const base = calls[0]?.at ?? Date.now();
for (const [index, call] of calls.entries()) {
  const offset = ((call.at - base) / 1000).toFixed(1);
  console.log(`\n[${index + 1}] +${offset}s  ${call.method}`);
  const payload = { ...call.payload } as Record<string, unknown>;
  if (typeof payload.text === "string" && payload.text.length > 0) {
    const text = String(payload.text);
    console.log(`    text (${text.length} chars):`);
    for (const line of text.split("\n")) console.log(`      ${line}`);
    delete payload.text;
  }
  console.log(`    ${JSON.stringify(payload)}`);
}

console.log(
  "\n── the agent ───────────────────────────────────────────────────",
);
for (const line of routerLog) console.log(`  ${line}`);

await botApi.shutdown();

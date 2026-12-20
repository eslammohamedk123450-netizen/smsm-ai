/**
 * Supabase Edge Function: telegram-webhook.
 *
 * Boots with or without a bot token. With no token the endpoint still answers -
 * /health says "not configured" in plain words - so adding the token later is a
 * secret change and a webhook registration, not a rebuild.
 *
 * The token itself is only ever read from the environment here, is never logged,
 * and never leaves this process except as part of a Bot API request.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { bootStatus, readConfig } from "./config.ts";
import { PLATFORM_OWNER_USER_ID, reportFailure } from "../_shared/error_report.ts";
import { createHandler } from "./handler.ts";
import { createSessionProvider } from "./session.ts";
import { SupabaseStore } from "./store.ts";
import { BOT_PROFILE, TelegramClient } from "./telegram_api.ts";

const config = readConfig((key) => Deno.env.get(key));
const status = bootStatus(config);
console.log(
  `telegram-webhook: ${
    status.configured ? "ready" : `not configured - ${status.reason}`
  }`,
);

const logger = (line: string) => console.log(line);

// Every one of these takes its fetch explicitly: a constructor that falls back to the global fetch is
// a constructor whose tests read the network.
const store = new SupabaseStore({
  url: config.supabaseUrl,
  serviceRoleKey: config.serviceRoleKey,
  fetchImpl: fetch,
});

const session = createSessionProvider({
  supabaseUrl: config.supabaseUrl,
  serviceRoleKey: config.serviceRoleKey,
  fetchImpl: fetch,
});

const telegram = new TelegramClient({
  apiBase: config.telegramApiBase,
  // An empty token keeps the client constructible before the token exists; the
  // webhook refuses updates until the channel is configured, so it is never used.
  token: config.botToken ?? "",
  logger,
  fetchImpl: fetch,
});

// The card Telegram shows for the bot, set from here so the token never leaves the function.
// Once per isolate, and only the fields that differ.
if (status.configured) {
  void telegram.ensureProfile(BOT_PROFILE).catch((error) =>
    logger(`telegram: bot profile failed: ${(error as Error).message}`)
  );
}

interface EdgeRuntimeLike {
  waitUntil?: (task: Promise<unknown>) => void;
}

const handler = createHandler({
  config,
  store,
  session,
  telegram,
  logger,
  background: (task: Promise<void>) => {
    const runtime =
      (globalThis as { EdgeRuntime?: EdgeRuntimeLike }).EdgeRuntime;
    if (runtime?.waitUntil) {
      runtime.waitUntil(task);
      return;
    }
    task.catch((error) =>
      logger(`telegram: background task failed: ${(error as Error).message}`)
    );
  },
});

/**
 * One failure the handler did not catch is one line in a log that dies with the isolate. It is
 * reported with the same shared budget as everything else, and the update still answers 200: a
 * non-2xx makes Telegram resend the same update, which would turn one crash into a loop.
 */
const errorClient = createClient(config.supabaseUrl, config.serviceRoleKey, {
  auth: { persistSession: false },
});

Deno.serve(async (request: Request) => {
  try {
    return await handler(request);
  } catch (error) {
    logger(`telegram: unhandled failure: ${(error as Error)?.name ?? "unknown"}`);
    void reportFailure({
      client: errorClient,
      userId: Deno.env.get("SOLINA_OWNER_USER_ID") || PLATFORM_OWNER_USER_ID,
      code: "unhandled_webhook_error",
      service: "telegram-webhook",
      fetchImpl: fetch,
    }).catch(() => undefined);
    return new Response("ok", { status: 200 });
  }
});

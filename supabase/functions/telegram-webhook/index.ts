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

import { bootStatus, readConfig } from "./config.ts";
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

const store = new SupabaseStore({
  url: config.supabaseUrl,
  serviceRoleKey: config.serviceRoleKey,
});

const session = createSessionProvider({
  supabaseUrl: config.supabaseUrl,
  serviceRoleKey: config.serviceRoleKey,
});

const telegram = new TelegramClient({
  apiBase: config.telegramApiBase,
  // An empty token keeps the client constructible before the token exists; the
  // webhook refuses updates until the channel is configured, so it is never used.
  token: config.botToken ?? "",
  logger,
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

Deno.serve(handler);

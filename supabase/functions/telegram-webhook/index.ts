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
import { createAccountDirectory } from "./account.ts";
import { createHandler } from "./handler.ts";
import { createMediaUploader } from "./media.ts";
import { resolveChannelSecrets } from "./secrets.ts";
import { createSessionProvider } from "./session.ts";
import { createSpeech } from "./speech.ts";
import { SupabaseStore } from "./store.ts";
import { TelegramClient } from "./telegram_api.ts";

const logger = (line: string) => console.log(line);

// The bot token and the webhook secret are read from Supabase Vault at boot; an
// environment variable overrides either one if it is ever set.
const resolved = await resolveChannelSecrets(
  readConfig((key) => Deno.env.get(key)),
  { log: logger },
);
const config = resolved.config;
const status = bootStatus(config);
console.log(
  `telegram-webhook: ${
    status.configured ? "ready" : `not configured - ${status.reason}`
  } (bot token: ${resolved.sources.botToken}, webhook secret: ${resolved.sources.webhookSecret})`,
);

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

interface EdgeRuntimeLike {
  waitUntil?: (task: Promise<unknown>) => void;
}

const directory = createAccountDirectory({
  supabaseUrl: config.supabaseUrl,
  serviceRoleKey: config.serviceRoleKey,
  logger,
});

// Voice in and voice out use the linked user's own deposited keys, read one at
// a time from the vault; nothing about them is kept in this process.
const speech = createSpeech({
  supabaseUrl: config.supabaseUrl,
  serviceRoleKey: config.serviceRoleKey,
  voiceId: config.ttsVoiceId,
  ttsModel: config.ttsModel,
  language: config.sttLanguage,
  log: logger,
});

const handler = createHandler({
  config,
  store,
  session,
  directory,
  speech,
  // A picture, a document or a video from the chat is registered through the same gateway the app
  // uploads to, with the user's own minted session, so every check the gateway makes still applies.
  media: createMediaUploader({
    supabaseUrl: config.supabaseUrl,
    anonKey: config.anonKey,
  }),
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

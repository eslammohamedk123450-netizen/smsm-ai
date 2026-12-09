/**
 * Runtime configuration for the Telegram channel.
 *
 * Every value comes from the environment at boot. The bot token is read here and
 * nowhere else: it is never logged, never put in an error message and never sent
 * back to a caller. A missing token is a normal state, not a failure - the
 * endpoint stays up and answers clearly that the channel is not configured yet.
 */

/** Telegram's hard limits, as published for bots. */
export const TELEGRAM_MAX_MESSAGE_CHARS = 4096;
export const TELEGRAM_MAX_INBOUND_FILE_BYTES = 20 * 1024 * 1024;
export const TELEGRAM_MAX_OUTBOUND_FILE_BYTES = 50 * 1024 * 1024;
/** One message per second per chat, with a little headroom for clock drift. */
export const TELEGRAM_CHAT_SEND_INTERVAL_MS = 1100;

/** Where the smsm-ai web app lives; used for the "open the app" button. */
const DEFAULT_APP_URL =
  "https://eslammohamedk123450-netizen.github.io/smsm-ai/";

export type EnvReader = (key: string) => string | undefined;

export interface ChannelConfig {
  /** Null until the owner pastes the BotFather token into the vault and it is set as a secret. */
  botToken: string | null;
  /** Telegram's X-Telegram-Bot-Api-Secret-Token value. Null means "refuse updates". */
  webhookSecret: string | null;
  supabaseUrl: string;
  anonKey: string;
  serviceRoleKey: string;
  telegramApiBase: string;
  agentUrl: string;
  publicBaseUrl: string;
  appUrl: string;
  /** The bot's own handle, for the "back to Telegram" redirect after sign-in. */
  botUsername: string;
  linkRequestTtlMinutes: number;
  maxLinkRequestsPerWindow: number;
  linkRequestWindowMinutes: number;
  /** Voice in: the language the transcriber is told to expect. */
  sttLanguage: string;
  /**
   * The account a Telegram chat binds to: "<user uuid>|<email>", read from the
   * vault at boot. The channel serves one account, and naming it here is what
   * makes a button tap enough to bind - the chat proves itself, the account is
   * configuration, not a guess.
   */
  ownerAccount: string | null;
  /** One-tap linking: how long a code lives, and how many a user may mint. */
  handoffTtlMinutes: number;
  maxHandoffCodesPerWindow: number;
  handoffWindowMinutes: number;
  /** Voice out: which ElevenLabs voice the channel speaks in, and its model. */
  ttsVoiceId: string;
  ttsModel: string;
}

function trimmed(env: EnvReader, key: string): string {
  return (env(key) ?? "").trim();
}

function stripTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

function positiveInt(value: string, fallback: number): number {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function readConfig(env: EnvReader): ChannelConfig {
  const supabaseUrl = stripTrailingSlash(trimmed(env, "SUPABASE_URL"));
  const publicBaseUrl = stripTrailingSlash(
    trimmed(env, "TELEGRAM_PUBLIC_BASE_URL") ||
      `${supabaseUrl}/functions/v1/telegram-webhook`,
  );
  const botToken = trimmed(env, "TELEGRAM_BOT_TOKEN");
  return {
    botToken: botToken.length > 0 ? botToken : null,
    webhookSecret: trimmed(env, "TELEGRAM_WEBHOOK_SECRET") || null,
    supabaseUrl,
    anonKey: trimmed(env, "SUPABASE_ANON_KEY"),
    serviceRoleKey: trimmed(env, "SUPABASE_SERVICE_ROLE_KEY"),
    telegramApiBase: stripTrailingSlash(
      trimmed(env, "TELEGRAM_API_BASE") || "https://api.telegram.org",
    ),
    agentUrl: stripTrailingSlash(
      trimmed(env, "TELEGRAM_AGENT_URL") ||
        `${supabaseUrl}/functions/v1/ai-router`,
    ),
    publicBaseUrl,
    appUrl: trimmed(env, "TELEGRAM_APP_URL") || DEFAULT_APP_URL,
    botUsername: trimmed(env, "TELEGRAM_BOT_USERNAME") || "solinassistantbot",
    linkRequestTtlMinutes: positiveInt(
      trimmed(env, "TELEGRAM_LINK_TTL_MINUTES"),
      15,
    ),
    maxLinkRequestsPerWindow: positiveInt(
      trimmed(env, "TELEGRAM_LINK_MAX_REQUESTS"),
      3,
    ),
    linkRequestWindowMinutes: positiveInt(
      trimmed(env, "TELEGRAM_LINK_WINDOW_MINUTES"),
      10,
    ),
    sttLanguage: trimmed(env, "TELEGRAM_STT_LANGUAGE") || "ar",
    ownerAccount: trimmed(env, "TELEGRAM_OWNER_ACCOUNT") || null,
    handoffTtlMinutes: positiveInt(
      trimmed(env, "TELEGRAM_HANDOFF_TTL_MINUTES"),
      10,
    ),
    maxHandoffCodesPerWindow: positiveInt(
      trimmed(env, "TELEGRAM_HANDOFF_MAX_CODES"),
      5,
    ),
    handoffWindowMinutes: positiveInt(
      trimmed(env, "TELEGRAM_HANDOFF_WINDOW_MINUTES"),
      10,
    ),
    ttsVoiceId: trimmed(env, "TELEGRAM_TTS_VOICE_ID") ||
      "EXAVITQu4vr4xnSDxMaL",
    ttsModel: trimmed(env, "TELEGRAM_TTS_MODEL") || "eleven_multilingual_v2",
  };
}

export interface OwnerIdentity {
  userId: string;
  email: string | null;
}

/** Parses "<uuid>|<email>"; anything else is no account at all. */
export function ownerIdentity(config: ChannelConfig): OwnerIdentity | null {
  const raw = (config.ownerAccount ?? "").trim();
  if (!raw) return null;
  const [id, ...rest] = raw.split("|");
  const userId = id.trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
    return null;
  }
  const email = rest.join("|").trim();
  return { userId, email: email.length > 0 ? email : null };
}

/**
 * Environment the endpoint cannot work without. The bot token is deliberately
 * absent: the channel must boot and report "not configured" before it exists.
 */
export function missingServerConfig(config: ChannelConfig): string[] {
  const missing: string[] = [];
  if (!config.supabaseUrl) missing.push("SUPABASE_URL");
  if (!config.anonKey) missing.push("SUPABASE_ANON_KEY");
  if (!config.serviceRoleKey) missing.push("SUPABASE_SERVICE_ROLE_KEY");
  return missing;
}

/**
 * What the function found in its own environment, as plain booleans.
 *
 * A deployed Supabase function is handed SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY by the platform, so nothing here is fetched from
 * anywhere. It exists so one request to /health after a deploy says whether the
 * mint has the key it needs, instead of the first linked message discovering it.
 */
export interface ChannelReadiness {
  supabase_url: boolean;
  anon_key: boolean;
  service_role_key: boolean;
  bot_token: boolean;
  webhook_secret: boolean;
}

export function readiness(config: ChannelConfig): ChannelReadiness {
  return {
    supabase_url: config.supabaseUrl.length > 0,
    anon_key: config.anonKey.length > 0,
    service_role_key: config.serviceRoleKey.length > 0,
    bot_token: config.botToken !== null,
    webhook_secret: config.webhookSecret !== null,
  };
}

export interface BootStatus {
  configured: boolean;
  reason: string;
  missing: string[];
}

/** One line of truth for the boot log and the /health response. */
export function bootStatus(config: ChannelConfig): BootStatus {
  const missing = missingServerConfig(config);
  if (missing.length > 0) {
    return {
      configured: false,
      reason: `server configuration is incomplete: ${missing.join(", ")}`,
      missing,
    };
  }
  if (!config.botToken) {
    return {
      configured: false,
      reason:
        "TELEGRAM_BOT_TOKEN is not set; the endpoint is live and will take updates as soon as it is",
      missing: ["TELEGRAM_BOT_TOKEN"],
    };
  }
  if (!config.webhookSecret) {
    return {
      configured: false,
      reason:
        "TELEGRAM_WEBHOOK_SECRET is not set; updates are refused until it is",
      missing: ["TELEGRAM_WEBHOOK_SECRET"],
    };
  }
  return { configured: true, reason: "ready", missing: [] };
}

/**
 * Resolving the channel's two secrets at boot.
 *
 * Both live in Supabase Vault, encrypted, like every other server credential in
 * this project. The function asks a service-role-only SQL function for each one
 * by name; an environment variable, if one is ever set, wins, so a deploy can
 * override without a code change. Values stay in this isolate's memory, are
 * never logged, and never appear in /health - only whether they arrived.
 */

import type { ChannelConfig } from "./config.ts";
import type { FetchLike } from "./telegram_api.ts";

export const VAULT_SECRET_NAMES = {
  botToken: "telegram-bot-token",
  webhookSecret: "telegram-webhook-secret",
  ownerAccount: "telegram-owner-account",
} as const;

export type SecretSource = "environment" | "vault" | "missing";

export interface ResolvedSecrets {
  config: ChannelConfig;
  sources: {
    botToken: SecretSource;
    webhookSecret: SecretSource;
    ownerAccount: SecretSource;
  };
}

interface ResolveOptions {
  fetchImpl?: FetchLike;
  log?: (line: string) => void;
}

export async function resolveChannelSecrets(
  config: ChannelConfig,
  options: ResolveOptions = {},
): Promise<ResolvedSecrets> {
  const fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const log = options.log ?? (() => {});

  const fromVault = async (name: string): Promise<string | null> => {
    if (!config.supabaseUrl || !config.serviceRoleKey) return null;
    try {
      const response = await fetchImpl(
        `${config.supabaseUrl}/rest/v1/rpc/telegram_channel_secret`,
        {
          method: "POST",
          headers: {
            apikey: config.serviceRoleKey,
            Authorization: `Bearer ${config.serviceRoleKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ p_name: name }),
        },
      );
      if (!response.ok) {
        const detail = (await response.text().catch(() => "")).slice(0, 160);
        log(
          `telegram: vault read of ${name} failed (${response.status}) ${detail}`,
        );
        return null;
      }
      const parsed = JSON.parse(await response.text()) as unknown;
      return typeof parsed === "string" && parsed.trim().length > 0
        ? parsed.trim()
        : null;
    } catch (error) {
      // A vault that cannot be read is a channel that is not configured, not a
      // crash: the endpoint stays up and /health says what is missing.
      log(
        `telegram: vault read of ${name} failed: ${(error as Error).message}`,
      );
      return null;
    }
  };

  const resolve = async (
    fromEnv: string | null,
    name: string,
  ): Promise<{ value: string | null; source: SecretSource }> => {
    if (fromEnv) return { value: fromEnv, source: "environment" };
    const value = await fromVault(name);
    return { value, source: value ? "vault" : "missing" };
  };

  const bot = await resolve(config.botToken, VAULT_SECRET_NAMES.botToken);
  const hook = await resolve(
    config.webhookSecret,
    VAULT_SECRET_NAMES.webhookSecret,
  );
  const owner = await resolve(
    config.ownerAccount,
    VAULT_SECRET_NAMES.ownerAccount,
  );

  return {
    config: {
      ...config,
      botToken: bot.value,
      webhookSecret: hook.value,
      ownerAccount: owner.value,
    },
    sources: {
      botToken: bot.source,
      webhookSecret: hook.source,
      ownerAccount: owner.source,
    },
  };
}

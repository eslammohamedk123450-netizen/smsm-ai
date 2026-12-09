/**
 * What the account calls itself.
 *
 * The bot's own greeting should use the name on the smsm-ai account, not the
 * Telegram display name a stranger typed. The name lives in suly_profiles, so
 * this asks that table with the service role and remembers the answer for the
 * life of the isolate. Nothing is hardcoded: if the account has no name, the
 * greeting simply does not use one.
 */

import type { FetchLike } from "./telegram_api.ts";

export interface AccountDirectory {
  displayName(userId: string): Promise<string | null>;
}

interface Options {
  supabaseUrl: string;
  serviceRoleKey: string;
  fetchImpl?: FetchLike;
  logger?: (line: string) => void;
}

export function createAccountDirectory(options: Options): AccountDirectory {
  const base = options.supabaseUrl.replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const cache = new Map<string, string | null>();

  return {
    async displayName(userId: string): Promise<string | null> {
      if (cache.has(userId)) return cache.get(userId) ?? null;
      if (!base || !options.serviceRoleKey) return null;
      try {
        const url = `${base}/rest/v1/suly_profiles?id=eq.${
          encodeURIComponent(userId)
        }&select=full_name&limit=1`;
        const response = await fetchImpl(url, {
          headers: {
            apikey: options.serviceRoleKey,
            Authorization: `Bearer ${options.serviceRoleKey}`,
          },
        });
        if (!response.ok) {
          options.logger?.(
            `telegram: profile lookup failed (${response.status})`,
          );
          return null;
        }
        const rows = (await response.json().catch(() => [])) as {
          full_name?: string | null;
        }[];
        const name = (rows[0]?.full_name ?? "").trim();
        const value = name.length > 0 ? name : null;
        cache.set(userId, value);
        return value;
      } catch (error) {
        // A greeting without a name is fine; a greeting that fails is not.
        options.logger?.(
          `telegram: profile lookup failed: ${(error as Error).message}`,
        );
        return null;
      }
    },
  };
}

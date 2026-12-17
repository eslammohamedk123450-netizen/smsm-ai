/**
 * Linking by code.
 *
 * The site mints a short code for the signed-in account and he types it in the chat. No URL, no
 * second sign-in, no page hop. The code is stored only as a hash, it is single use, it expires in
 * ten minutes, and the attempt lock - not its length - is what makes guessing useless.
 *
 * Redemption is one atomic claim: a code that two chats race for produces exactly one link.
 */

import type { FetchLike } from "./telegram_api.ts";
import { sha256Hex } from "./store.ts";

/**
 * 30 symbols with no look-alikes: no 0/O, no 1/I/L, no U.
 *
 * 30, not 32, and the length is not asserted too tightly: the first live code came back as five
 * characters because the database indexed the alphabet by 32. The bot takes what the mint can
 * produce - five or six - so a code printed on the site is never refused for its length.
 */
export const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
export const CODE_LENGTH = 6;
const CODE_PATTERN = /^[2-9A-HJKMNP-TV-Z]{5,6}$/;
export const MAX_CODE_FAILURES = 5;
export const CODE_LOCK_MINUTES = 15;

/**
 * The code as he typed it, or null when the message is not a code at all.
 *
 * Lowercase, spaces, dashes, dots and underscores are forgiven: he reads it off one screen and
 * types it on another, and every typo costs him an attempt.
 */
export function normalizeLinkCode(text: string | null | undefined): string | null {
  if (typeof text !== "string") return null;
  const cleaned = text
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[\s\-_.]+/gu, "");
  return CODE_PATTERN.test(cleaned) ? cleaned : null;
}

export type RedeemOutcome =
  | { kind: "linked"; userId: string }
  | { kind: "unknown"; remaining: number }
  | { kind: "expired" }
  | { kind: "used" }
  | { kind: "locked"; minutes: number };

export interface RedeemInput {
  telegramUserId: number;
  chatId: number;
  code: string;
  username?: string | null;
  firstName?: string | null;
}

interface CodeLinkingOptions {
  url: string;
  serviceRoleKey: string;
  /** Required: a path that falls through to the global fetch is a path whose test verdict
   * depends on the network. */
  fetchImpl: FetchLike;
  now?: () => number;
}

interface AttemptRow {
  failures?: number;
  window_started_at?: string;
  locked_until?: string | null;
}

export function createCodeLinking(options: CodeLinkingOptions) {
  const base = `${options.url.replace(/\/+$/, "")}/rest/v1`;
  const key = options.serviceRoleKey;
  const fetchImpl = options.fetchImpl;
  if (typeof options.fetchImpl !== "function") {
    throw new Error("code_link needs an injected fetchImpl: this path must never read over the live network");
  }
  const now = options.now ?? (() => Date.now());
  const headers = (extra: Record<string, string> = {}) => ({
    apikey: key,
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
    ...extra,
  });

  async function readAttempts(telegramUserId: number): Promise<AttemptRow | null> {
    const response = await fetchImpl(
      `${base}/telegram_code_attempts?telegram_user_id=eq.${telegramUserId}&select=failures,window_started_at,locked_until&limit=1`,
      { headers: headers() },
    );
    if (!response.ok) return null;
    const rows = (await response.json().catch(() => null)) as AttemptRow[] | null;
    return Array.isArray(rows) ? rows[0] ?? null : null;
  }

  async function lockMinutes(telegramUserId: number): Promise<number> {
    const row = await readAttempts(telegramUserId);
    const until = row?.locked_until ? Date.parse(row.locked_until) : Number.NaN;
    if (!Number.isFinite(until) || until <= now()) return 0;
    return Math.max(1, Math.ceil((until - now()) / 60_000));
  }

  /** Counts a wrong code against the chat, and says how many attempts are left. */
  async function noteFailure(telegramUserId: number): Promise<number> {
    const row = await readAttempts(telegramUserId);
    const windowStart = row?.window_started_at ? Date.parse(row.window_started_at) : Number.NaN;
    const fresh = !Number.isFinite(windowStart) ||
      now() - windowStart > CODE_LOCK_MINUTES * 60_000;
    const failures = (fresh ? 0 : Number(row?.failures ?? 0)) + 1;
    const lockedUntil = failures >= MAX_CODE_FAILURES
      ? new Date(now() + CODE_LOCK_MINUTES * 60_000).toISOString()
      : null;
    await fetchImpl(`${base}/telegram_code_attempts?on_conflict=telegram_user_id`, {
      method: "POST",
      headers: headers({ Prefer: "resolution=merge-duplicates,return=minimal" }),
      body: JSON.stringify({
        telegram_user_id: telegramUserId,
        failures,
        window_started_at: fresh
          ? new Date(now()).toISOString()
          : row?.window_started_at,
        locked_until: lockedUntil,
      }),
    }).catch(() => undefined);
    return Math.max(0, MAX_CODE_FAILURES - failures);
  }

  async function clearFailures(telegramUserId: number): Promise<void> {
    await fetchImpl(
      `${base}/telegram_code_attempts?telegram_user_id=eq.${telegramUserId}`,
      { method: "DELETE", headers: headers() },
    ).catch(() => undefined);
  }

  /** One atomic claim: the row comes back only to the caller that spent it. */
  async function claim(codeHash: string): Promise<string | null> {
    const response = await fetchImpl(
      `${base}/telegram_link_codes?code_hash=eq.${codeHash}&used_at=is.null&expires_at=gt.${
        encodeURIComponent(new Date(now()).toISOString())
      }&select=user_id`,
      {
        method: "PATCH",
        headers: headers({ Prefer: "return=representation" }),
        body: JSON.stringify({ used_at: new Date(now()).toISOString() }),
      },
    );
    if (!response.ok) return null;
    const rows = (await response.json().catch(() => null)) as
      | { user_id?: string }[]
      | null;
    const userId = Array.isArray(rows) ? rows[0]?.user_id : null;
    return userId ? String(userId) : null;
  }

  async function classify(codeHash: string): Promise<"expired" | "used" | "unknown"> {
    const response = await fetchImpl(
      `${base}/telegram_link_codes?code_hash=eq.${codeHash}&select=used_at,expires_at&limit=1`,
      { headers: headers() },
    );
    if (!response.ok) return "unknown";
    const rows = (await response.json().catch(() => null)) as
      | { used_at?: string | null; expires_at?: string }[]
      | null;
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) return "unknown";
    if (row.used_at) return "used";
    const expires = Date.parse(String(row.expires_at ?? ""));
    return Number.isFinite(expires) && expires <= now() ? "expired" : "unknown";
  }

  return {
    normalize: normalizeLinkCode,

    async redeem(input: RedeemInput): Promise<RedeemOutcome> {
      const locked = await lockMinutes(input.telegramUserId);
      if (locked > 0) return { kind: "locked", minutes: locked };

      const codeHash = await sha256Hex(input.code);
      const userId = await claim(codeHash);
      if (userId) {
        await fetchImpl(`${base}/telegram_links?on_conflict=telegram_user_id`, {
          method: "POST",
          headers: headers({ Prefer: "resolution=merge-duplicates,return=minimal" }),
          body: JSON.stringify({
            telegram_user_id: input.telegramUserId,
            user_id: userId,
            telegram_username: input.username ?? null,
            telegram_first_name: input.firstName ?? null,
            linked_at: new Date(now()).toISOString(),
            revoked_at: null,
          }),
        });
        await clearFailures(input.telegramUserId);
        return { kind: "linked", userId };
      }

      const verdict = await classify(codeHash);
      if (verdict === "expired") return { kind: "expired" };
      if (verdict === "used") return { kind: "used" };
      const remaining = await noteFailure(input.telegramUserId);
      return { kind: "unknown", remaining };
    },
  };
}

export type CodeLinking = ReturnType<typeof createCodeLinking>;

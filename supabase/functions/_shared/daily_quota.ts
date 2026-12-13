// supabase/functions/_shared/daily_quota.ts
//
// The free-launch cap, spent in one place.
//
// The count itself lives in the database (`public.suly_consume_daily_quota`), keyed to the person and
// the Cairo day, so the app, the bot and the site cannot each keep their own tally. This module only
// asks for one use and reads the answer; it holds no number, because the number is a setting the
// owner changes without a rebuild.
//
// A refusal is not a failure: the person can act on it, so it keeps its own words. An answer that
// could not be read is a failure of the service, and the caller shows the one sentence instead.

export type QuotaKind = "message" | "image";

export interface QuotaAllowed {
  ok: true;
  used: number;
  limit: number;
  resetsAt: string | null;
}

export interface QuotaRefused {
  ok: false;
  /** `exceeded` is the person's own allowance; `unavailable` is our side failing to answer. */
  reason: "exceeded" | "unavailable";
  detail: string;
  used: number;
  limit: number;
  resetsAt: string | null;
}

export type QuotaOutcome = QuotaAllowed | QuotaRefused;

/** The one RPC call this module makes, shaped so a test can hand it a fake. */
export type QuotaRpc = (
  fn: string,
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: { message?: string } | null }>;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function firstRow(data: unknown): Record<string, unknown> {
  if (Array.isArray(data)) return asRecord(data[0]);
  return asRecord(data);
}

function positive(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

/**
 * Spends one use of `kind` for this account today.
 *
 * The database increments only when the use is allowed, so a refused attempt costs the person
 * nothing and the first message after the reset starts the day at one.
 */
export async function consumeDailyQuota(
  rpc: QuotaRpc,
  userId: string,
  kind: QuotaKind,
): Promise<QuotaOutcome> {
  if (!userId) {
    return {
      ok: false,
      reason: "unavailable",
      detail: "no user id",
      used: 0,
      limit: 0,
      resetsAt: null,
    };
  }
  const { data, error } = await rpc("suly_consume_daily_quota", {
    p_user_id: userId,
    p_kind: kind,
  });
  if (error) {
    return {
      ok: false,
      reason: "unavailable",
      detail: String(error.message ?? "the quota function did not answer"),
      used: 0,
      limit: 0,
      resetsAt: null,
    };
  }
  const row = firstRow(data);
  const used = positive(row.used);
  const limit = positive(row.daily_limit);
  const resetsAt = typeof row.resets_at === "string" ? row.resets_at : null;
  if (row.allowed === true) return { ok: true, used, limit, resetsAt };
  if (row.allowed === false) {
    return {
      ok: false,
      reason: "exceeded",
      detail: "the daily allowance is spent",
      used,
      limit,
      resetsAt,
    };
  }
  // An answer that says neither yes nor no is not a yes.
  return {
    ok: false,
    reason: "unavailable",
    detail: "the quota answer carried no decision",
    used,
    limit,
    resetsAt,
  };
}

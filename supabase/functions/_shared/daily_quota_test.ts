// supabase/functions/_shared/daily_quota_test.ts
//
// The rule: one use is asked for, the database's answer decides, and an answer nobody can read is
// never treated as a yes. Run with:
//   deno test supabase/functions/_shared/daily_quota_test.ts

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { consumeDailyQuota, type QuotaRpc } from "./daily_quota.ts";

const USER = "f980820b-f59d-453c-9df8-2b9afc695c74";

function fakeRpc(answer: { data?: unknown; error?: { message?: string } | null }): {
  rpc: QuotaRpc;
  calls: { fn: string; args: Record<string, unknown> }[];
} {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const rpc: QuotaRpc = (fn, args) => {
    calls.push({ fn, args });
    return Promise.resolve({ data: answer.data ?? null, error: answer.error ?? null });
  };
  return { rpc, calls };
}

Deno.test("an allowed use spends one, and the numbers come back as they were given", async () => {
  const { rpc, calls } = fakeRpc({
    data: [{ allowed: true, used: 12, daily_limit: 50, resets_at: "2026-12-13T22:00:00+00:00" }],
  });
  const outcome = await consumeDailyQuota(rpc, USER, "message");
  assertEquals(outcome.ok, true);
  if (outcome.ok) {
    assertEquals(outcome.used, 12);
    assertEquals(outcome.limit, 50);
    assertEquals(outcome.resetsAt, "2026-12-13T22:00:00+00:00");
  }
  assertEquals(calls.length, 1);
  assertEquals(calls[0].fn, "suly_consume_daily_quota");
  assertEquals(calls[0].args.p_user_id, USER);
  assertEquals(calls[0].args.p_kind, "message");
});

Deno.test("a spent allowance is a refusal the person can act on, not a failure", async () => {
  const { rpc } = fakeRpc({
    data: [{ allowed: false, used: 50, daily_limit: 50, resets_at: "2026-12-13T22:00:00+00:00" }],
  });
  const outcome = await consumeDailyQuota(rpc, USER, "message");
  assertEquals(outcome.ok, false);
  if (!outcome.ok) {
    assertEquals(outcome.reason, "exceeded");
    assertEquals(outcome.limit, 50);
  }
});

Deno.test("an answer that cannot be read is not a yes", async () => {
  const failed = fakeRpc({ error: { message: "connection reset" } });
  const failedOutcome = await consumeDailyQuota(failed.rpc, USER, "message");
  assertEquals(failedOutcome.ok, false);
  if (!failedOutcome.ok) assertEquals(failedOutcome.reason, "unavailable");

  const empty = fakeRpc({ data: [] });
  const emptyOutcome = await consumeDailyQuota(empty.rpc, USER, "message");
  assertEquals(emptyOutcome.ok, false);
  if (!emptyOutcome.ok) assertEquals(emptyOutcome.reason, "unavailable");

  const noDecision = fakeRpc({ data: [{ used: 3, daily_limit: 50 }] });
  const noDecisionOutcome = await consumeDailyQuota(noDecision.rpc, USER, "message");
  assertEquals(noDecisionOutcome.ok, false);
  if (!noDecisionOutcome.ok) assertEquals(noDecisionOutcome.reason, "unavailable");
});

Deno.test("the kind travels as the database expects, so images and messages are counted apart", async () => {
  const { rpc, calls } = fakeRpc({ data: [{ allowed: true, used: 1, daily_limit: 6 }] });
  await consumeDailyQuota(rpc, USER, "image");
  assertEquals(calls[0].args.p_kind, "image");
});

Deno.test("no account is never spent against", async () => {
  const { rpc, calls } = fakeRpc({ data: [{ allowed: true, used: 1, daily_limit: 50 }] });
  const outcome = await consumeDailyQuota(rpc, "", "message");
  assertEquals(outcome.ok, false);
  assertEquals(calls.length, 0);
});

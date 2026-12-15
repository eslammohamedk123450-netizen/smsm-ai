import { CHAIN_TAIL_MS, chainDeadline, hedgeStartDelayMs, retryAfterTransient } from "./chain_budget.ts";

// The retry a busy provider earns, measured against the chain it has to share.
//
// Live shape at 01:31 EET: free_race_timeout_ms is 20000, so the chain deadline is the first horse's
// 20s plus the 3s tail. luna's own allowance is its response_timeout of 15s.

Deno.test("a 503 that comes back at once still leaves the next horse its tail", () => {
  const start = 1_000_000;
  const deadline = chainDeadline(start, 20000);
  const budget = retryAfterTransient({ now: start + 400, deadline, ownBudget: 15000, waitMs: 800 });
  if (budget === null) throw new Error("a fast 503 must earn the retry");
  if (budget > 15000) throw new Error("the retry may not exceed the candidate's own allowance");
  if (start + 400 + 800 + budget > deadline - CHAIN_TAIL_MS) throw new Error("the retry ate the next horse's tail");
});

Deno.test("a horse that hung for its whole allowance still leaves room for one more ask", () => {
  const start = 1_000_000;
  const deadline = chainDeadline(start, 20000);
  const budget = retryAfterTransient({ now: start + 15000, deadline, ownBudget: 15000, waitMs: 800 });
  if (budget === null) throw new Error("there is still room after a 15s hang");
  if (budget !== 4200) throw new Error(`expected 4200ms left, got ${budget}`);
});

Deno.test("when the chain has nothing left, there is no retry to make", () => {
  const start = 1_000_000;
  const deadline = chainDeadline(start, 20000);
  if (retryAfterTransient({ now: start + 22800, deadline, ownBudget: 15000, waitMs: 800 }) !== null) {
    throw new Error("a chain with no room must not pretend to retry");
  }
});

Deno.test("the hedge is measured from the turn, not from the first candidate", () => {
  // Pre-model work measured at 2.7-4.5s tonight: if the hedge counted from the candidate's start it
  // would fire 3s after that, which is 6-8s after he asked.
  const turn = 1_000_000;
  if (hedgeStartDelayMs({ turnStartedAt: turn, now: turn + 200 }) !== 2800) throw new Error("a fast turn hedges 2.8s later");
  if (hedgeStartDelayMs({ turnStartedAt: turn, now: turn + 3200 }) !== 0) throw new Error("a turn already past 3s hedges at once");
  if (hedgeStartDelayMs({ turnStartedAt: turn, now: turn + 9000 }) !== 0) throw new Error("never a negative delay");
});

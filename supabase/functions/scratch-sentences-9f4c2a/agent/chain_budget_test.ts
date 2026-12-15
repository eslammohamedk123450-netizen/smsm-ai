// supabase/functions/ai-router/agent/chain_budget_test.ts
//
// The live turn this is written against: 100.5 seconds, 60.5 of them three 20s waits that returned
// nothing. These tests are about the arithmetic that turns three allowances into one and a tail.

import { CHAIN_TAIL_MS, chainDeadline, nextCandidateBudget } from "./chain_budget.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const PER_CANDIDATE = 17000;

Deno.test("a healthy first horse keeps its whole allowance", () => {
  const start = 1_000_000;
  const deadline = chainDeadline(start, PER_CANDIDATE);
  // The first horse asks at the moment it starts and gets its allowance untouched, which is what
  // keeps the lane's own p95 (15.7s) inside it.
  check(nextCandidateBudget({ now: start, deadline, ownBudget: PER_CANDIDATE }) === PER_CANDIDATE, "the first horse lost part of its allowance");
  check(deadline === start + PER_CANDIDATE + CHAIN_TAIL_MS, `the deadline is not one allowance plus the tail: ${deadline - start}`);
});

Deno.test("three dead horses cost one allowance and a tail, not three allowances", () => {
  const start = 1_000_000;
  const deadline = chainDeadline(start, PER_CANDIDATE);
  // Horse one runs its full allowance and returns nothing.
  let now = start + PER_CANDIDATE;
  const second = nextCandidateBudget({ now, deadline, ownBudget: PER_CANDIDATE });
  check(second === CHAIN_TAIL_MS, `the second horse should get the tail, got ${second}`);
  // Horse two also returns nothing; the chain is over rather than starting a third full wait.
  now += CHAIN_TAIL_MS;
  check(nextCandidateBudget({ now, deadline, ownBudget: PER_CANDIDATE }) === null, "a third full allowance was granted after two dead horses");
  // Total: 17s + 3s = 20s, against 60s before.
  check(now - start === PER_CANDIDATE + CHAIN_TAIL_MS, `the chain spent ${now - start}ms`);
});

Deno.test("a candidate's own allowance still wins when it is the smaller one", () => {
  const start = 0;
  const deadline = chainDeadline(start, PER_CANDIDATE);
  // A provider that declares a 5s timeout keeps its 5s, tail or no tail.
  check(nextCandidateBudget({ now: start, deadline, ownBudget: 5000 }) === 5000, "a short provider budget was widened");
});

Deno.test("a chain with nothing left grants nothing", () => {
  const deadline = chainDeadline(0, PER_CANDIDATE);
  check(nextCandidateBudget({ now: deadline, deadline, ownBudget: PER_CANDIDATE }) === null, "a horse started after the deadline");
  check(nextCandidateBudget({ now: deadline + 5000, deadline, ownBudget: PER_CANDIDATE }) === null, "a horse started well after the deadline");
  check(nextCandidateBudget({ now: 0, deadline, ownBudget: 0 }) === null, "a zero allowance was treated as a budget");
});

Deno.test("the chat free chain uses the chain deadline, not one allowance per horse", async () => {
  // index.ts cannot be run in a test, so the wiring is read: inside the block that walks the free
  // candidates, each budget must come from this module, or the 60s of waits comes back.
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  const start = source.indexOf("const freeChainStartedAt = Date.now();");
  const end = source.indexOf("if (!winner && !req.signal.aborted", start);
  check(start > 0 && end > start, "the free chain block is not where it was");
  const chain = source.slice(start, end);
  check(chain.includes("chainDeadline(freeChainStartedAt, settings.freeRaceTimeoutMs)"), "the chain deadline is not built from the allowance");
  check(chain.includes("nextCandidateBudget({ now: Date.now(), deadline: freeChainDeadline, ownBudget })"), "a horse is given its own allowance without asking the chain");
  check(chain.includes("if (candidateBudget === null) break;"), "a chain with nothing left still starts another horse");
  // And the allowance itself is untouched: this is a chain change, not a budget cut.
  check(chain.includes("Math.min(settings.freeRaceTimeoutMs, providerTimeout, modelTimeout)"), "the per-candidate allowance changed size");
});

// supabase/functions/ai-router/agent/chain_budget_test.ts
//
// The live turn this is written against: 100.5 seconds, 60.5 of them three 20s waits that returned
// nothing. These tests are about the arithmetic that turns three allowances into one and a tail.

import { CHAIN_CEILING_MS, CHAIN_TAIL_MS, chainDeadline, MAX_TAIL_HORSES, nextCandidateBudget } from "./chain_budget.ts";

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
  check(chain.includes("chainDeadline(\n    freeChainStartedAt,\n    firstHorseBudget,\n    Math.min(MAX_TAIL_HORSES, Math.max(0, boundedFreeCandidates.length - 1)),\n  )"), "the chain deadline is not built from the first horse's allowance and the horses behind it");
  // The order decides who answers, so the first horse's allowance is the settings row, not the
  // number the whole turn shares. A literal here would be a budget nobody can change without a deploy.
  check(chain.includes("settings.chatFirstModelBudgetMs"), "the first horse's allowance does not come from its own row");
  check(chain.includes("freeIndex === 0\n        ? firstHorseBudget"), "the first horse is not the one that gets the row's allowance");
  check(!/\b30_?000\b/.test(chain), "a first-model budget was typed into the chain instead of read from the row");
  check(chain.includes("nextCandidateBudget({ now: Date.now(), deadline: freeChainDeadline, ownBudget, capMs: freeIndex === 0 ? undefined : CHAIN_TAIL_MS })"), "a horse is given its own allowance without asking the chain");
  check(chain.includes("for (const [freeIndex, candidate] of boundedFreeCandidates.entries())"), "the chain no longer knows which horse it is on, so it cannot cap the tails");
  check(chain.includes("if (candidateBudget === null) break;"), "a chain with nothing left still starts another horse");
  // And the allowance itself is untouched: this is a chain change, not a budget cut.
  check(chain.includes("Math.min(settings.freeRaceTimeoutMs, providerTimeout, modelTimeout)"), "the per-candidate allowance changed size");
});

// The live chain on 16 Dec: a 20000ms allowance and nineteen candidates in the order the resolver
// returned. The first horse timed out at 20003ms and exactly one horse behind it got the same 3s.
Deno.test("a dead first horse leaves three tails, not one shared tail", () => {
  const start = 1_000_000;
  const allowance = 20000;
  const deadline = chainDeadline(start, allowance, MAX_TAIL_HORSES);
  check(deadline === start + allowance + CHAIN_TAIL_MS * MAX_TAIL_HORSES, `the deadline is ${deadline - start}ms, not the allowance plus three tails`);
  check(deadline - start <= CHAIN_CEILING_MS, `the chain passed its ceiling: ${deadline - start}ms`);
  // Walk it the way index.ts walks it: the first horse gets its allowance, every horse after it
  // gets one tail, and the chain is over when there is no tail left.
  const heard: number[] = [];
  let now = start;
  for (let i = 0; i < 6; i += 1) {
    const budget = nextCandidateBudget({ now, deadline, ownBudget: allowance, capMs: i === 0 ? undefined : CHAIN_TAIL_MS });
    if (budget === null) break;
    heard.push(budget);
    now += budget;
  }
  check(heard[0] === allowance, `the first horse lost part of its allowance: ${heard[0]}`);
  check(heard.length === 1 + MAX_TAIL_HORSES, `the chain heard ${heard.length} horses, not ${1 + MAX_TAIL_HORSES}`);
  check(heard.slice(1).every((budget) => budget === CHAIN_TAIL_MS), `a tail horse got something other than a tail: ${heard.slice(1)}`);
  check(now - start <= CHAIN_CEILING_MS, `the chain spent ${now - start}ms`);
});

// The planted failure: without the cap the second horse takes every millisecond that is left and the
// horses behind it are unreachable, which is the empty turn this change exists for. If the cap is
// ever dropped from the caller, this goes red.
Deno.test("an uncapped second horse swallows the chain and a capped one does not", () => {
  const start = 1_000_000;
  const allowance = 20000;
  const deadline = chainDeadline(start, allowance, MAX_TAIL_HORSES);
  const uncapped = nextCandidateBudget({ now: start + allowance, deadline, ownBudget: allowance });
  check(uncapped === CHAIN_TAIL_MS * MAX_TAIL_HORSES, `expected the whole remainder ${CHAIN_TAIL_MS * MAX_TAIL_HORSES}ms, got ${uncapped}`);
  const capped = nextCandidateBudget({ now: start + allowance, deadline, ownBudget: allowance, capMs: CHAIN_TAIL_MS });
  check(capped === CHAIN_TAIL_MS, `the cap did not apply: ${capped}`);
});

Deno.test("the ceiling never shrinks the first horse's own allowance", () => {
  const start = 0;
  const deadline = chainDeadline(start, 120000, 3);
  // The ceiling caps the tails, not the first horse: a caller with a long allowance keeps it, and
  // one tail stays behind it so a dead first horse still has a horse behind it.
  check(deadline === start + 120000 + CHAIN_TAIL_MS, `a long allowance was cut to ${deadline}ms`);
});

// The settings row can raise the first horse's allowance to the ceiling itself. When it does, the
// horses behind it must still be heard from: the arithmetic that makes that true is the floor on
// the ceiling, and without it a 30s first budget left every tail at zero.
Deno.test("a first allowance at the settings default still leaves a horse behind it", () => {
  const start = 0;
  const allowance = 30000;
  const deadline = chainDeadline(start, allowance, MAX_TAIL_HORSES);
  check(deadline === start + allowance + CHAIN_TAIL_MS, `the chain kept ${deadline - start}ms, not the allowance plus one tail`);
  const first = nextCandidateBudget({ now: start, deadline, ownBudget: allowance, capMs: undefined });
  check(first === allowance, `the first horse got ${first}ms of its ${allowance}ms`);
  const second = nextCandidateBudget({ now: start + allowance, deadline, ownBudget: allowance, capMs: CHAIN_TAIL_MS });
  check(second === CHAIN_TAIL_MS, `the horse behind a dead first horse got ${second}ms`);
});

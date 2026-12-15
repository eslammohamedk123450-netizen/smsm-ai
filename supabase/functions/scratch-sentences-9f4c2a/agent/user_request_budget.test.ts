// Tests for the per-user request budget. The refusal is a sentence a person reads, so
// the tests pin both the arithmetic and the fact that the refusal is polite.
import { evaluateUserBudget } from "./user_request_budget.ts";

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

Deno.test("under the limit the request goes through and says how many are left", () => {
  const decision = evaluateUserBudget({ used: 3, limit: 10, windowMinutes: 60 });
  assert(decision.allowed === true, "3 of 10 is allowed");
  assert(decision.remaining === 7, "the remaining count is exact");
  assert(decision.message === "", "an allowed request is not given a refusal sentence");
});

Deno.test("at the limit the request is refused politely, with a wait and an offer", () => {
  const decision = evaluateUserBudget({ used: 10, limit: 10, windowMinutes: 60, minutesUntilOldestExpires: 12 });
  assert(decision.allowed === false, "the limit is a limit");
  assert(decision.retryAfterMinutes === 12, "it says how long to wait");
  assert(decision.message.includes("12"), "the wait is in the sentence");
  assert(decision.message.includes("أرفعه"), "it offers to raise the limit instead of just refusing");
});

Deno.test("over the limit stays refused and never reports negative remaining", () => {
  const decision = evaluateUserBudget({ used: 40, limit: 10, windowMinutes: 60 });
  assert(decision.allowed === false, "still refused");
  assert(decision.remaining === 0, "remaining never goes negative");
});

Deno.test("a cleared limit means unlimited rather than a refusal for everyone", () => {
  const decision = evaluateUserBudget({ used: 500, limit: 0, windowMinutes: 60 });
  assert(decision.allowed === true, "zero means unlimited, not zero");
  assert(decision.remaining === -1, "unlimited is reported as unknown, not as a count");
});

Deno.test("a broken window or count cannot turn into a lockout", () => {
  const decision = evaluateUserBudget({ used: Number.NaN, limit: 5, windowMinutes: 0 });
  assert(decision.allowed === true, "a broken count is not a refusal");
  assert(decision.limit === 5, "the limit is still reported");
});

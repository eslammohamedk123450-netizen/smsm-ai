// supabase/functions/ai-router/agent/call_budget_test.ts
//
// The turn's clock was added on 19 Dec and missed twice on 20 Dec, both times by a call site written
// outside runInTurn: the repair check ran with no deadline and took the pool's full timeout. A comment
// is not a guard. `collectStep` now takes its budget as a required argument, and this is the rule it
// runs before contacting a provider.

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { callBudgetAllowsStart } from "./turn_budget.ts";

Deno.test("a call with no deadline left is refused before it starts", () => {
  const now = 1_000_000;
  assertEquals(callBudgetAllowsStart({ deadlineAtMs: 0, nowMs: now }), false, "a call with no deadline was allowed");
  assertEquals(callBudgetAllowsStart({ deadlineAtMs: now - 1, nowMs: now }), false, "a call past its deadline was allowed");
  assertEquals(callBudgetAllowsStart({ deadlineAtMs: Number.NaN, nowMs: now }), false, "a call with an unreadable deadline was allowed");
  assertEquals(callBudgetAllowsStart({ deadlineAtMs: now + 1, nowMs: now }), true, "a call with time left was refused");
});

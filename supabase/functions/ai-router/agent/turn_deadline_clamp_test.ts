// A call may not outlive the turn that is paying for it.
//
// Measured 20 Dec on turn 93e75aee: the second model call took its full 25,000ms with 23,000ms left in
// the turn, and the person was told the turn ran out of time. The clamp was written in a comment above
// `turnDeadlineAtMs` and never ran, because nothing ever assigned that value - the rule existed and the
// code did not.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { clampedCallTimeout, TURN_WALL_CLOCK_MS } from "./turn_budget.ts";

Deno.test("a second call gets what is left of the turn, not its own budget", () => {
  // The measured case: 25s of budget, 23s left.
  assertEquals(clampedCallTimeout({ callBudgetMs: 25_000, deadlineAtMs: 1_000_000 + 23_000, nowMs: 1_000_000 }), 23_000);
});

Deno.test("a call inside a long turn keeps its own budget", () => {
  assertEquals(clampedCallTimeout({ callBudgetMs: 15_000, deadlineAtMs: 1_000_000 + 40_000, nowMs: 1_000_000 }), 15_000);
});

Deno.test("no turn running means no clamp", () => {
  assertEquals(clampedCallTimeout({ callBudgetMs: 25_000, deadlineAtMs: 0, nowMs: 1_000_000 }), 25_000);
});

Deno.test("a call past the deadline still gets a second, and never a negative timeout", () => {
  assertEquals(clampedCallTimeout({ callBudgetMs: 25_000, deadlineAtMs: 1_000_000 - 5_000, nowMs: 1_000_000 }), 1_000);
  // The floor wins over a smaller budget: the point of it is that no call is given nothing.
  assertEquals(clampedCallTimeout({ callBudgetMs: 800, deadlineAtMs: 1_000_000 + 10, nowMs: 1_000_000 }), 1_000);
});

Deno.test("the deadline has a value: index.ts assigns it before the loop and clears it after", async () => {
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  assert(source.includes("turnDeadlineAtMs = TURN_WALL_CLOCK_MS > 0 ? Date.now() + TURN_WALL_CLOCK_MS : 0;"), "the turn deadline is never given a value, so the clamp is dead code");
  assert(source.includes("clampedCallTimeout({ callBudgetMs: callBudget"), "the call timeout does not go through the clamp");
  assert(/turnDeadlineAtMs = 0;/.test(source), "the deadline is never cleared after the loop");
  assertEquals(TURN_WALL_CLOCK_MS > 0, true);
});

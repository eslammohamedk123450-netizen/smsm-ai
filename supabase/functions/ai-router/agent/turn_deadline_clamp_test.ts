// A call may not outlive the turn that is paying for it, and a turn may not outlive itself.
//
// Measured 20 Dec on turn 93e75aee: the second model call took its full 25,000ms with 23,000ms left in
// the turn. The clamp was written in a comment above a module value nothing ever assigned, so it never
// ran. The first fix assigned that value before the loop and cleared it after - and the reviewer refused
// it: a loop that throws skips the clearing, and every later turn in the isolate then clamps its calls
// to the one-second floor. So the state moved into agent/turn_clock.ts, one turn opens and closes it,
// and the close is in a `finally`. These tests run the case instead of reading the source for it.

import { assertEquals } from "jsr:@std/assert@1";
import { clampedCallTimeout } from "./turn_budget.ts";
import { runInTurn, turnDeadlineAtMs } from "./turn_clock.ts";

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

Deno.test("a turn that throws leaves no deadline behind for the next turn", async () => {
  const t0 = 1_000_000;
  let threw = false;
  try {
    await runInTurn({ wallClockMs: 45_000, nowMs: t0 }, async () => {
      throw new Error("the planner blew up");
    });
  } catch {
    threw = true;
  }
  assertEquals(threw, true, "the test's own turn did not throw");
  assertEquals(turnDeadlineAtMs(), 0, "the deadline survived a turn that threw, so the next turn inherits it");
  // The next, healthy turn in the same isolate: its first call gets its own budget, not the floor.
  assertEquals(clampedCallTimeout({ callBudgetMs: 25_000, deadlineAtMs: turnDeadlineAtMs(), nowMs: t0 + 1 }), 25_000);
});

Deno.test("a healthy turn's call is clamped to what is left, and the clock is cleared after", async () => {
  const t0 = 2_000_000;
  const timeout = await runInTurn({ wallClockMs: 45_000, nowMs: t0 }, async () =>
    clampedCallTimeout({ callBudgetMs: 25_000, deadlineAtMs: turnDeadlineAtMs(), nowMs: t0 + 22_000 }));
  assertEquals(timeout, 23_000);
  assertEquals(turnDeadlineAtMs(), 0, "the clock was left set after a healthy turn");
});

Deno.test("two turns in a row do not share a deadline", async () => {
  const first = await runInTurn({ wallClockMs: 10_000, nowMs: 5_000_000 }, async () => turnDeadlineAtMs());
  const second = await runInTurn({ wallClockMs: 45_000, nowMs: 9_000_000 }, async () => turnDeadlineAtMs());
  assertEquals(first, 5_010_000);
  assertEquals(second, 9_045_000);
});

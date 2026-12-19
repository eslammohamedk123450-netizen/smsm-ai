// A step does not start with less time than its kind needs.
//
// Measured 19 Dec on workspace e64fa0e0: step-2 started at 11:43:14.596 with 1.1 seconds left of a 45s
// turn and a planner whose p50 is 28.8s, so it could only fail - and the answer the turn already had
// (step-0 had written it) was never served.

import { assertEquals } from "jsr:@std/assert@1";
import { canStartStep, PLANNER_TYPICAL_MS, TOOL_TYPICAL_MS, TURN_WALL_CLOCK_MS } from "./turn_budget.ts";

Deno.test("the step that measured this may not start", () => {
  assertEquals(canStartStep({ remainingMs: 1_100, typicalMs: PLANNER_TYPICAL_MS }), false);
  assertEquals(canStartStep({ remainingMs: 0, typicalMs: PLANNER_TYPICAL_MS }), false);
});

Deno.test("a step with its typical time in hand may start", () => {
  assertEquals(canStartStep({ remainingMs: PLANNER_TYPICAL_MS + 1, typicalMs: PLANNER_TYPICAL_MS }), true);
  assertEquals(canStartStep({ remainingMs: TURN_WALL_CLOCK_MS, typicalMs: TOOL_TYPICAL_MS }), true);
  assertEquals(canStartStep({ remainingMs: TOOL_TYPICAL_MS + 1, typicalMs: TOOL_TYPICAL_MS }), true);
});

Deno.test("a turn whose whole budget is shorter than one call is not swallowed by the rule", () => {
  assertEquals(canStartStep({ remainingMs: 4_000, typicalMs: PLANNER_TYPICAL_MS, budgetMs: 5_000 }), true);
  assertEquals(canStartStep({ remainingMs: 0, typicalMs: PLANNER_TYPICAL_MS, budgetMs: 5_000 }), false);
});

Deno.test("an unknown duration never blocks a step", () => {
  assertEquals(canStartStep({ remainingMs: 500, typicalMs: 0 }), true);
  assertEquals(canStartStep({ remainingMs: Number.POSITIVE_INFINITY, typicalMs: PLANNER_TYPICAL_MS }), true);
});

Deno.test("the numbers are the ones measured, and the turn cannot fit two planner calls", () => {
  assertEquals(PLANNER_TYPICAL_MS, 28_800);
  assertEquals(TOOL_TYPICAL_MS, 7_400);
  assertEquals(TURN_WALL_CLOCK_MS < PLANNER_TYPICAL_MS * 2, true, "a 45s turn cannot fit two planner calls");
});

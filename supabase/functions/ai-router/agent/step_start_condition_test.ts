// A step does not start with less time than its kind needs.
//
// Measured 19 Dec on workspace e64fa0e0: step-2 started at 11:43:14.596 with 1.1 seconds left of a 45s
// turn, so it could only fail - and the answer the turn already had (step-0 had written it) was never
// served.
//
// Measured again the same evening on the live rows: the rule was asking every step for the planner's
// 28.8s, and 28.8s was never a call's time at all - it was the p50 of a whole turn. A turn whose planner
// call took 11.9s had 20 seconds of its 45 left, the next step was refused, and eight turns that day
// ended in turn_deadline at the act step with the answer already reachable. The case that failed is the
// first test below, and it is the reason this file changed.
//
// The loop's own use of the rule is proved by running the loop, not by reading its source: the last
// test below drives runAgentLoop with a turn clock and a tool call, and the two cases it runs differ
// only in the time left when the second step would start. Read as text, a comment carrying the right
// call would keep the old assertion green while the loop asked the wrong number - which is exactly the
// failure this file was written for.

import { assertEquals } from "jsr:@std/assert@1";
import { runAgentLoop, type AgentTool } from "./orchestrator.ts";
import {
  canStartStep,
  PLANNER_TYPICAL_MS,
  STEP_TYPICAL_MS,
  TOOL_TYPICAL_MS,
  TURN_WALL_CLOCK_MS,
  typicalMsForStep,
} from "./turn_budget.ts";

Deno.test("the case that failed live: 20 seconds left of a 45s turn, an act step, and it must start", () => {
  // The live turn: planner call 11.9s, 45s budget, so ~20s left when step 1 was about to start.
  const remainingMs = TURN_WALL_CLOCK_MS - 25_000;
  assertEquals(remainingMs, 20_000);
  assertEquals(canStartStep({ remainingMs, typicalMs: typicalMsForStep(1), budgetMs: TURN_WALL_CLOCK_MS }), true);
  // And the same twenty seconds were not enough for the old number, which is what made it fail.
  assertEquals(canStartStep({ remainingMs, typicalMs: 28_800, budgetMs: TURN_WALL_CLOCK_MS }), false);
});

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

Deno.test("the numbers are the ones measured on the call rows, not on the turn rows", () => {
  assertEquals(TURN_WALL_CLOCK_MS, 45_000);
  assertEquals(PLANNER_TYPICAL_MS, 8_300, "first call of a turn: p50 8,290ms, n=256");
  assertEquals(STEP_TYPICAL_MS, 9_700, "a later step's call: p50 9,704ms, n=125");
  assertEquals(TOOL_TYPICAL_MS, 7_400);
  // The property the old number was chosen for, restated on the measured ones: a 45s turn fits the
  // planning call and at least one later step, which is what a turn with a tool in it actually does.
  assertEquals(TURN_WALL_CLOCK_MS > PLANNER_TYPICAL_MS + STEP_TYPICAL_MS, true, "a 45s turn fits a plan and a step");
});

Deno.test("the first step is planned at the planner's time and every later step at its own", () => {
  assertEquals(typicalMsForStep(0), PLANNER_TYPICAL_MS);
  assertEquals(typicalMsForStep(1), STEP_TYPICAL_MS);
  assertEquals(typicalMsForStep(3), STEP_TYPICAL_MS);
});

/**
 * The loop, driven rather than read.
 *
 * Step 0 calls a tool, so the loop has to decide whether step 1 may start; step 1 answers. The only
 * thing that differs between the two runs below is the turn clock handed in and the time step 0 spends,
 * so the time left when step 1 is weighed is the only variable. The gap between the two measured
 * numbers (8.3s for the planner, 9.7s for a later step) is 1.4s wide, so the second run sits inside
 * it, with about 800ms of room on each side.
 *
 * The budget has to stay above a later step's own time for that run to mean anything: a budget shorter
 * than one call is deliberately allowed to start a step with any time left at all, so a 9s budget would
 * answer a different question than the one asked here.
 */
async function runTurn(wallClockMs: number, spendMs = 0): Promise<{ status: string; reason?: string; planned: number[] }> {
  const planned: number[] = [];
  const probe: AgentTool = { name: "probe", description: "reads nothing", effect: "read", inputSchema: { type: "object", properties: {} } };
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "اقرا الحاجة دي" }],
    tools: [probe],
    maxSteps: 3,
    wallClockMs,
    plan: async (_messages, _tools, index) => {
      planned.push(index);
      if (index > 0) return { action: "respond" as const, answer: "خلاص" };
      if (spendMs > 0) await new Promise((resolve) => setTimeout(resolve, spendMs));
      return { action: "tool" as const, tool: "probe", input: {} };
    },
    execute: async () => ({ ok: true }),
  });
  const reason = (result as { reason?: string }).reason;
  return { status: result.status, reason, planned };
}

Deno.test("the loop asks the rule for the step's own time, not the planner's for every step", async () => {
  // Twenty seconds left, and the second step's own time is 9.7s: it starts and the turn is answered.
  // The number this replaced, 28.8s, refused exactly this turn - the live failure at the top of the file.
  const twenty = await runTurn(20_000);
  assertEquals(twenty.planned, [0, 1], "a 20s turn starts its second step");
  assertEquals(twenty.status, "completed");

  // Twelve seconds of turn, three of them spent by the first step, so about nine are left when the
  // second step is weighed: less than its own 9.7s, more than the planner's 8.3s. It may not start, and
  // the turn ends as a recorded deadline instead of spending its last seconds on a call that cannot
  // finish. A loop that asked the planner's number for every step would start it here.
  const nine = await runTurn(12_000, 2_900);
  assertEquals(nine.planned, [0], "9s left does not start a step that needs 9.7s");
  assertEquals(nine.status, "failed");
  assertEquals(nine.reason, "turn_deadline");
});

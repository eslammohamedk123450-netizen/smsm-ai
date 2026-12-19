// A turn has a deadline, and it ends inside the turn instead of after it.
//
// Measured 19 Dec: a turn started at 08:52:39Z, its third planner call started at 08:53:38Z and never
// came back - no finished row, no timeout, no failover. Every call had its own timeout; the turn had
// none, so the platform killed the isolate and the rows it had opened stayed `running` for good. The
// person watches a typing indicator that never stops, and no code is left alive to say why.
//
// The loop now carries a budget and checks it between steps, and the sentence for the failure is the
// one in FAILURE_SENTENCES.turn_deadline. The test scales the budget down (milliseconds instead of the
// production 45 seconds) because the property under test is the deadline, not its size - and a test
// that spends a real minute inside a gate is a test people turn off.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runAgentLoop } from "./orchestrator.ts";
import type { AgentTool } from "./orchestrator.ts";
import { TURN_WALL_CLOCK_MS } from "./turn_budget.ts";
import { FAILURE_SENTENCES } from "../../_shared/turn_failure.ts";

const tool: AgentTool = {
  name: "web.search",
  description: "Search the web.",
  inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  effect: "read",
} as unknown as AgentTool;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

Deno.test("a planner call slower than the turn's budget ends the turn as a recorded failure", async () => {
  const started = Date.now();
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "بكام الدولار النهاردة؟" }],
    tools: [tool],
    maxSteps: 5,
    wallClockMs: 30,
    // The shape that hung: a call that comes back long after the turn should have ended.
    plan: async () => {
      await sleep(120);
      return { action: "respond", answer: "رد متأخر" } as never;
    },
    execute: async () => null,
  });
  const spent = Date.now() - started;
  assertEquals(result.status, "failed");
  if (result.status !== "failed") return;
  assertEquals(result.reason, "turn_deadline");
  // It ended because of the budget, not because the call returned.
  assert(spent < 120, `the turn waited for the call: ${spent}ms`);
});

Deno.test("the person reads a sentence for that ending, and it is not the generic one", () => {
  const sentence = FAILURE_SENTENCES.turn_deadline;
  assert(typeof sentence === "string" && sentence.length > 10, "no sentence for turn_deadline");
  assert(/وقت/u.test(sentence), `the sentence does not name the time: ${sentence}`);
  assertEquals(sentence === FAILURE_SENTENCES.max_steps, false, "the deadline shares the max_steps sentence");
});

Deno.test("a turn inside its budget is untouched", async () => {
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "أهلاً" }],
    tools: [tool],
    maxSteps: 5,
    wallClockMs: 5_000,
    plan: async () => ({ action: "respond", answer: "أهلاً بيك" }) as never,
    execute: async () => null,
  });
  assertEquals(result.status, "completed");
});

Deno.test("the production budget leaves time to write the failure row", () => {
  // The platform's ceiling is what kills the isolate; the budget has to end the turn well before it.
  assert(TURN_WALL_CLOCK_MS >= 20_000 && TURN_WALL_CLOCK_MS <= 60_000, `unexpected budget: ${TURN_WALL_CLOCK_MS}`);
});

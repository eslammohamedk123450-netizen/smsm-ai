import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runAgentLoop } from "./orchestrator.ts";
import type { AgentTool } from "./orchestrator.ts";

// A write that ran in this turn does not run again when the turn replans. Measured 21 Dec: task.create
// at 08:18:31 and again at 08:18:45 in one turn, two rows in user_tasks, because the replan started a
// new loop and `writeAttempted` is per loop. The guard is on the arguments and it outlives the loop.

const taskTool: AgentTool = {
  name: "task.create",
  description: "أنشئ تذكير",
  effect: "write",
};

Deno.test("a write that already ran in this turn is replayed, not run again", async () => {
  const ran: string[] = [];
  const priorWrites = new Map<string, unknown>();
  let call = 0;
  const options = {
    messages: [],
    tools: [taskTool],
    priorWrites,
    confirmedWrite: true,
    onEffectReplayed: () => {},
    async plan() {
      call += 1;
      // The same call twice: the shape a reviewer rejection produces when the turn replans.
      return { action: "tool", tool: "task.create", input: { title: "اشرب مياه", run_at: "2026-12-21T08:28:31Z" } };
    },
    async execute(tool: string, input: Record<string, unknown>) {
      ran.push(`${tool}:${JSON.stringify(input)}`);
      return { ok: true, task_id: "one" };
    },
  } as never;
  const first = await runAgentLoop(options);
  const second = await runAgentLoop(options);
  assertEquals(ran.length, 1, "the write ran more than once in one turn");
  assertEquals(typeof second, "object");
  assertEquals(typeof first, "object");
});

Deno.test("the fingerprint ignores key order, so a reordered call is the same write", async () => {
  const priorWrites = new Map<string, unknown>();
  let runs = 0;
  const options = {
    messages: [],
    tools: [taskTool],
    priorWrites,
    confirmedWrite: true,
    onEffectReplayed: () => {},
    async plan() {
      runs += 1;
      return runs === 1
        ? { action: "tool", tool: "task.create", input: { a: 1, b: 2 } }
        : { action: "tool", tool: "task.create", input: { b: 2, a: 1 } };
    },
    async execute() {
      return { ok: true };
    },
  } as never;
  await runAgentLoop(options);
  await runAgentLoop(options);
  assertEquals(priorWrites.size, 1, "the same write under two key orders counted twice");
});

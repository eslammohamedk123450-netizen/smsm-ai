import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runAgentLoop, toolCorrectionNote, type AgentDecision, type AgentLoopStep, type AgentMessage, type AgentTool } from "./orchestrator.ts";

const tools: AgentTool[] = [
  { name: "vault.list", description: "list the vault", effect: "read", available: true },
  { name: "web.search", description: "search", effect: "read", available: true },
];

/** A planner that reads from a script and records what it was shown. */
function scriptedPlanner(decisions: AgentDecision[]) {
  const seen: AgentMessage[][] = [];
  return {
    seen,
    plan: async (messages: AgentMessage[]): Promise<AgentDecision> => {
      seen.push([...messages]);
      const next = decisions.shift();
      if (!next) throw new Error("planner ran out of script");
      return next;
    },
  };
}

Deno.test("no-tool correction: an answer with no tool step is asked again, and the tool then runs", async () => {
  const planner = scriptedPlanner([
    { action: "respond", answer: "لا توجد أداة تعرض الخزنة." },
    { action: "tool", tool: "vault.list", input: {} },
    { action: "respond", answer: "خزنتك فاضية دلوقتي." },
  ]);
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "إيه اللي في خزنتي؟" }],
    tools,
    plan: planner.plan,
    execute: async () => ({ entries: [] }),
    toolWorkRequired: () => true,
  });
  assertEquals(result.status, "completed");
  assertEquals(planner.seen.length, 3);
  const toolSteps = result.steps.filter((step) => step.kind === "tool" && step.status === "completed");
  assertEquals(toolSteps.length, 1);
  assertEquals(toolSteps[0].tool, "vault.list");
  const second = planner.seen[1].map((message) => message.content).join("\n");
  assertEquals(second.includes("You answered without calling any tool"), true);
  assertEquals(second.includes("vault.list"), true);
});

Deno.test("no-tool correction: a refusal that survives the second pass is accepted, not looped", async () => {
  const planner = scriptedPlanner([
    { action: "respond", answer: "لا توجد أداة تقدر تعمل كده." },
    { action: "respond", answer: "لا توجد أداة تقدر تعمل كده." },
  ]);
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "اعمل حاجة مستحيلة" }],
    tools,
    plan: planner.plan,
    execute: async () => ({}),
    toolWorkRequired: () => true,
  });
  assertEquals(result.status, "completed");
  assertEquals(planner.seen.length, 2);
  if (result.status === "completed") assertEquals(result.answer.includes("لا توجد أداة"), true);
});

Deno.test("no-tool correction: a plain chat request is never corrected", async () => {
  const planner = scriptedPlanner([{ action: "respond", answer: "أهلاً" }]);
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "ازيك" }],
    tools,
    plan: planner.plan,
    execute: async () => ({}),
    toolWorkRequired: () => false,
  });
  assertEquals(result.status, "completed");
  assertEquals(planner.seen.length, 1);
});

Deno.test("no-tool correction: the note names the tools that were actually offered", () => {
  const note = toolCorrectionNote(tools);
  assertEquals(note.includes("vault.list"), true);
  assertEquals(note.includes("web.search"), true);
});

Deno.test("no-tool correction: if the second pass cannot get a decision, the first answer is returned rather than failing the turn", async () => {
  let calls = 0;
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "إيه اللي في خزنتي؟" }],
    tools,
    plan: async () => {
      calls += 1;
      if (calls === 1) return { action: "respond", answer: "لا توجد أداة." };
      throw new Error("no_ready_candidate_within_20000ms");
    },
    execute: async () => ({}),
    toolWorkRequired: () => true,
  });
  assertEquals(result.status, "completed");
  if (result.status === "completed") assertEquals(result.answer, "لا توجد أداة.");
});

Deno.test("no-tool correction: the step that answered in prose is closed as rejected, not left running", async () => {
  // Measured 19 Dec on two turns: the loop refused a prose answer and moved on without closing the
  // step, so the row stayed `running` and the turn's own close rewrote it as `failed
  // workspace_closed`. The row then named the turn's end as the reason the step failed, and its
  // recorded decision was the answer that had already been refused.
  const seen: AgentLoopStep[] = [];
  const planner = scriptedPlanner([
    { action: "respond", answer: "البحث اترفض في اللفة دي." },
    { action: "tool", tool: "web.search", input: { query: "سعر آيفون" } },
    { action: "respond", answer: "السعر اللي في النتيجة كذا." },
  ]);
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "بكام آيفون 17 برو النهاردة؟" }],
    tools,
    plan: planner.plan,
    execute: async () => ({ data: { results: [] } }),
    toolWorkRequired: () => true,
    onStep: (step) => {
      seen.push(step);
    },
  });
  const rejected = result.steps.filter((step) => step.error === "rejected_prose_answer");
  assertEquals(rejected.length, 1, "the refused answer closes its own step");
  assertEquals(rejected[0].index, 0);
  assertEquals(rejected[0].status, "failed");
  // The same step reaches the caller that writes the durable row: a closure the row never hears
  // about is the failure this test exists for.
  assertEquals(seen.some((step) => step.error === "rejected_prose_answer" && step.index === 0), true);
  assertEquals(result.status, "completed");
});

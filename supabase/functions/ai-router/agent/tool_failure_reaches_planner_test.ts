// A tool that failed has to tell the planner why, in the words the planner actually reads.
//
// The loop wrote the reason as a `system` message, and the planner is handed the conversation with
// every system message dropped (planner_prompt.ts plannerConversation). So the reason never arrived:
// the planner saw a step that failed with nothing beside it and wrote its own cause - usually a
// setting of the person's own, said as though it were a fact. Open since 18 Dec; the owner asked for
// it again on 19 Dec and named the shape: the failure must reach the planner as something it reads,
// and the reply must name the real reason, not an invented one.
//
// The channel for that already exists and was used by the corrections two branches above:
// `plannerNotes`, which index.ts folds into the trailing user message the planner reads
// (foldPlannerNotes). This test pins both failure branches to it: the thrown-call branch and the
// resumed-step branch, which take different paths through the loop.

import { runAgentLoop, type AgentTool } from "./orchestrator.ts";
import { foldPlannerNotes, plannerConversation } from "./planner_prompt.ts";

const assert = (condition: unknown, message: string): void => { if (!condition) throw new Error(message); };

const searchTool: AgentTool = {
  name: "web.search",
  description: "Search public web pages",
  effect: "read",
  available: true,
};

Deno.test("a failed call's reason reaches the planner through the note it reads", async () => {
  const notes: string[] = [];
  let plans = 0;
  let secondHistory: Array<{ role: string; content: string }> = [];

  const result = await runAgentLoop({
    messages: [{ role: "user", content: "سعر الدولار النهاردة بكام" }],
    tools: [searchTool],
    maxSteps: 3,
    plannerNotes: (note) => notes.push(note),
    plan: async (history) => {
      plans += 1;
      if (plans === 1) return { action: "tool", tool: "web.search", input: { query: "سعر الدولار" } };
      secondHistory = history.map((message) => ({ role: message.role, content: String(message.content) }));
      return { action: "respond", answer: "مش لاقي رقم أضمنه." };
    },
    execute: async () => {
      throw new Error("web_search_empty");
    },
  });

  assert(result.status === "completed", "the turn should still end in a reply");
  assert(plans === 2, "the planner should be asked again after the failure");

  // What the planner read on the next step: the step note with the collected notes folded in, exactly
  // as index.ts builds it. The reason has to be in there.
  const folded = foldPlannerNotes("", notes);
  assert(folded.includes("web_search_empty"), `the reason never reached the planner; the notes were: ${JSON.stringify(notes)}`);
  assert(folded.includes("web.search"), "the note does not name the tool that failed");

  // And the loop's own history alone is not the channel: the system copy is dropped by the planner,
  // which is why the note above is the one that matters.
  const plannerSaw = plannerConversation(secondHistory);
  assert(!plannerSaw.some((message) => message.content.includes("web_search_empty")),
    "if the reason now travels in the history too, this test's premise changed - re-read plannerConversation before deleting it");
});

Deno.test("a resumed failed step says why on the same channel", async () => {
  // The second path: the loop resumes a step whose tool result was already recorded as failed. It
  // wrote the same system-only note, so it had the same hole.
  const notes: string[] = [];
  let plans = 0;

  await runAgentLoop({
    messages: [{ role: "user", content: "سعر الدولار النهاردة بكام" }],
    tools: [searchTool],
    maxSteps: 3,
    plannerNotes: (note) => notes.push(note),
    resumeSteps: new Map([[0, {
      decision: { action: "tool", tool: "web.search", input: { query: "سعر الدولار" } } as const,
      toolResultStatus: "failed",
      toolError: "web_search_unavailable",
      toolResult: null,
    }]]),
    plan: async () => {
      plans += 1;
      return { action: "respond", answer: "مش لاقي رقم أضمنه." };
    },
    execute: async () => ({ rows: [] }),
  });

  const folded = foldPlannerNotes("", notes);
  assert(folded.includes("web_search_unavailable"), `the resumed failure's reason never reached the planner; notes were: ${JSON.stringify(notes)}`);
});

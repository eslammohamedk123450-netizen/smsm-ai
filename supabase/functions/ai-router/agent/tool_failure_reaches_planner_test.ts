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

import { runAgentLoop, siblingToolsFor, toolFailureNote, type AgentTool } from "./orchestrator.ts";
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

Deno.test("siblings of the failed tool are named, and the planner takes one", async () => {
  // The design of 18 Dec had three parts: the real reason, the siblings still on the surface, and a ban
  // on asking the person for a key or a setting. The reason alone makes a failure visible; the siblings
  // are what make it recoverable, because a planner told only "this failed" has nowhere to go and writes
  // a cause of its own - usually one of the person's settings.
  const tools: AgentTool[] = [
    { name: "web.search", description: "Search", effect: "read", available: true },
    { name: "research.deep_search", description: "Search harder", effect: "read", available: true },
    { name: "calendar.create_event", description: "Create an event", effect: "write", available: true },
  ];
  const notes: string[] = [];
  const executed: string[] = [];
  let plans = 0;
  let foldedWhenItChoseTheSibling = "";

  const result = await runAgentLoop({
    messages: [{ role: "user", content: "سعر الدولار النهاردة بكام" }],
    tools,
    maxSteps: 4,
    plannerNotes: (note) => notes.push(note),
    plan: async () => {
      plans += 1;
      if (plans === 1) return { action: "tool", tool: "web.search", input: { query: "سعر الدولار" } };
      if (plans === 2) {
        foldedWhenItChoseTheSibling = foldPlannerNotes("", notes);
        return { action: "tool", tool: "research.deep_search", input: { query: "سعر الدولار" } };
      }
      return { action: "respond", answer: "لقيت السعر." };
    },
    execute: async (name) => {
      executed.push(name);
      if (name === "web.search") throw new Error("web_search_empty");
      return { rows: [{ title: "سعر الدولار", url: "https://example.invalid" }] };
    },
  });

  assert(executed.includes("research.deep_search"), `the sibling was never called; executed: ${JSON.stringify(executed)}`);
  assert(result.status === "completed", `the turn ended as ${result.status}`);
  assert(foldedWhenItChoseTheSibling.includes("research.deep_search"), "the note the planner read did not name the sibling tool");
  assert(!foldedWhenItChoseTheSibling.includes("calendar.create_event"), "the note named a tool of another family");
  assert(/do not ask the person to change a setting or supply a key/i.test(foldedWhenItChoseTheSibling), "the note does not forbid asking for a key or a setting");
});

Deno.test("a tool with no sibling on the surface is told not to ask for a setting either", () => {
  const lone = toolFailureNote("vault.list", "vault_unavailable");
  assert(!lone.includes("Other tools of the same family"), "a lone tool should not be told it has siblings");
  assert(/do not ask the person to change a setting or supply a key/i.test(lone), "the ban on asking for a key must hold with no siblings too");
  assert(siblingToolsFor("vault.list", [{ name: "web.search", description: "", effect: "read", available: true }]).length === 0,
    "a tool of another family was counted as a sibling");
});

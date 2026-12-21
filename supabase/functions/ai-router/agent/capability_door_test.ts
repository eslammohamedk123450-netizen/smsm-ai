// supabase/functions/ai-router/agent/capability_door_test.ts
//
// The two rules of the door, as tests: the door is the only way to a skill, and it cannot run a write.
//
// These are the two ways this change could hurt him. A skill that arrives on the surface without the
// model asking for it is the word list rebuilt one layer down, and it is the reason the door went
// uncalled: whatever the regex had already offered, the model did not have to ask for. A door that
// opens a write family and lets it run without the card is a change to his accounts made by a model
// that was asked a question.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  CAPABILITY_DOOR_TOOL,
  MAX_DOOR_FAMILIES,
  autoOpenFor,
  capabilityDoorTool,
  doorFamilyNames,
  doorOpenedNote,
  doorRefusalNote,
  doorToolsFor,
  familyFromDoorInput,
  resolveRoute,
  routeDecisionRecord,
} from "./capability_door.ts";
import { FAMILY_OFFERS, familySkillIds, familySkillTools, offeredSkillIds } from "./skill_tools.ts";
import { getSkill } from "../skills/registry.ts";
import { runAgentLoop, type AgentTool } from "./orchestrator.ts";

const doorNames = doorFamilyNames();

Deno.test("the door names every skill this build can run, and nothing outside it", () => {
  const tool = capabilityDoorTool();
  assertEquals(tool.name, CAPABILITY_DOOR_TOOL);
  // The menu is a skill list, not a family list: the model names the skill it wants instead of naming a
  // family and hoping the right skill is inside it. 92 ids, the allow-list exactly.
  const schema = tool.inputSchema as { properties: { skill: { enum: string[] } }; required: string[] };
  assertEquals(schema.required, ["skill"]);
  assertEquals(schema.properties.skill.enum, offeredSkillIds());
  assert(offeredSkillIds().length >= 18, `the menu should cover every runnable skill, got ${offeredSkillIds().length}`);
  // The description has to carry the families in his words, or the model is choosing blind.
  for (const family of doorNames) assert(tool.description.includes(family), `the index is missing ${family}`);
  // A door changes nothing, so it is never behind an approval card of its own.
  assertEquals(tool.effect, "read");
  assertEquals(tool.requiresApproval, false);
});

Deno.test("a request no word list matched can still open the skill it needs", () => {
  // «مين فاز في ماتش الأهلي امبارح» matched no family and the skill surface came out empty on dev,
  // 20 Dec. The menu names every runnable skill on every turn, so the model can name one - and naming
  // it opens its family without a single word of the request being read.
  assertEquals(familyFromDoorInput({ skill: "gmail.search" }), "gmail");
  assertEquals(familyFromDoorInput({ skill: "document.word" }), "documents");
  assertEquals(familyFromDoorInput({ skill: " Gmail.Search " }), "gmail");
  // A name that is not a skill this build runs opens nothing, and the refusal is the useful list.
  assertEquals(familyFromDoorInput({ skill: "web.search" }), null);
  assertEquals(familyFromDoorInput({ skill: "nope.nope" }), null);
});

Deno.test("a door answer is read in the shapes a model actually sends", () => {
  assertEquals(familyFromDoorInput({ family: "gmail" }), "gmail");
  assertEquals(familyFromDoorInput({ family: " Gmail " }), "gmail");
  assertEquals(familyFromDoorInput({ capability: "calendar" }), "calendar");
  assertEquals(familyFromDoorInput({ family: "google_calendar" }), "calendar");
  assertEquals(familyFromDoorInput({ family: "الإيميل" }), "gmail");
  assertEquals(familyFromDoorInput({ family: "المواعيد" }), "calendar");
  assertEquals(familyFromDoorInput({ family: "nonsense" }), null);
  assertEquals(familyFromDoorInput({}), null);
  assertEquals(familyFromDoorInput(null), null);
});

Deno.test("the words open nothing: the door is the only way to a skill", () => {
  // Every one of these sentences matched a family's regex before this change, and the family's skills
  // were on the planner's surface without the model asking for them. That is what made the door
  // uncalled: the answer was already there. Now the surface carries the door and nothing else, and the
  // family arrives because the model named it.
  for (const text of [
    "شوف مواعيدي بكرة الصبح",
    "اقرا آخر إيميل جالي",
    "اكتبلي خطاب رسمي للبنك",
    "اعمل لي ملف Word فيه مقال",
    "فكريني بعد عشر دقايق أشرب مياه",
    "مين فاز في ماتش الأهلي امبارح",
  ]) {
    const decision = resolveRoute({ text });
    assertEquals(decision.offered, [], `"${text}" still opened a family from its words`);
    assertEquals(decision.source, "none", `"${text}" reports a route it did not take`);
    assertEquals(doorToolsFor(decision), [], `"${text}" still put a skill on the surface`);
  }
});

Deno.test("every family in the index opens by name through the door", () => {
  // The door's menu names skills, and a skill belongs to one family. Whatever a person says, the family
  // it lives in is reachable by asking for it - so no family is behind a word list that has to match.
  for (const family of doorNames) {
    const decision = resolveRoute({ text: "", doorCalls: [family] });
    assertEquals(decision.offered, [family], `the door did not open ${family}`);
    assertEquals(decision.source, "door");
    const tools = doorToolsFor(decision).map((tool) => tool.name);
    assert(tools.length > 0, `${family} opened but carries no runnable tool`);
    for (const tool of familySkillTools(family)) {
      assert(tools.includes(tool.name), `${family}: ${tool.name} is runnable and was left off the surface`);
    }
  }
});

Deno.test("a sentence no word list matched reaches its skill through the door", async () => {
  // The whole route in one loop: the model reads the sentence, names the family it needs, and the skill
  // it named is executed on the next step. The sentence here matches no family word, which is the case
  // the regex could not serve at all.
  const calendar = familySkillTools("calendar");
  const skill = calendar.find((tool) => tool.name === "calendar.list_events");
  assert(skill, "calendar.list_events should be runnable");
  const decisions = [
    { action: "tool" as const, tool: CAPABILITY_DOOR_TOOL, input: { skill: "calendar.list_events" } },
    { action: "tool" as const, tool: "calendar.list_events", input: { range: "tomorrow" } },
    { action: "respond" as const, answer: "عندك اجتماعين بكرة." },
  ];
  const executed: string[] = [];
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "إيه اللي ورايا بكرة؟" }],
    tools: [capabilityDoorTool(), skill],
    maxSteps: 4,
    confirmedWrite: false,
    plan: async () => decisions.shift() ?? { action: "respond", answer: "خلاص." },
    execute: async (tool: string) => {
      executed.push(tool);
      return { ok: true, result: "09:00 مراجعة، 14:00 مكالمة" };
    },
  });
  assertEquals(result.status, "completed");
  assertEquals(executed, [CAPABILITY_DOOR_TOOL, "calendar.list_events"]);
});

Deno.test("the door adds families and records what it could not open", () => {
  const decision = resolveRoute({ text: "مين آخر واحد كاتبلي؟", doorCalls: ["gmail", "nonsense", "gmail"] });
  assertEquals(decision.door, ["gmail"]);
  assertEquals(decision.offered, ["gmail"]);
  assertEquals(decision.refused, ["nonsense"]);
  assertEquals(decision.source, "door");
  const refusal = doorRefusalNote(decision.refused);
  assert(refusal.includes("nonsense"));
  assert(refusal.includes("gmail"));

  const two = resolveRoute({ text: "اقرا آخر إيميل وشوف مواعيدي", doorCalls: ["gmail", "calendar"] });
  assertEquals(two.source, "door");
  assertEquals(two.offered, ["gmail", "calendar"]);

  const nothing = resolveRoute({ text: "ازيك عامل ايه النهاردة" });
  assertEquals(nothing.source, "none");
  assertEquals(nothing.offered, []);
});

Deno.test("one turn cannot open the whole index through the door", () => {
  const calls = doorNames.slice(0, MAX_DOOR_FAMILIES + 4);
  const decision = resolveRoute({ text: "ساعدني في حاجة", doorCalls: calls });
  assertEquals(decision.door.length, MAX_DOOR_FAMILIES);
  assertEquals(decision.dropped.length, calls.length - MAX_DOOR_FAMILIES);
});

Deno.test("the door opens a write family, and the write still stops at the card", async () => {
  // Every write skill behind any door must carry its approval, and the door must not be able to
  // strip it: this is the property, checked over the whole registry rather than one example.
  let writeSkills = 0;
  for (const family of doorNames) {
    for (const tool of familySkillTools(family)) {
      if (tool.effect !== "write") continue;
      writeSkills += 1;
      assertEquals(tool.requiresApproval, true, `${family}: ${tool.name} is a write with no approval`);
    }
  }
  assert(writeSkills > 0, "no write skill behind any door, so this test proves nothing");

  // The loop itself: a planner that opens a write family and then calls its write skill must stop at
  // the card, and the executor must never see the call.
  const gmail = FAMILY_OFFERS.gmail;
  const writeSkill = gmail.skills.find((id) => {
    const tool = familySkillTools("gmail").find((entry) => entry.name === id);
    return tool?.effect === "write";
  });
  assert(typeof writeSkill === "string", "gmail should have a write skill behind its door");
  const writeTool = familySkillTools("gmail").find((tool) => tool.name === writeSkill)!;
  // Whatever the skill declares as required, filled, so the turn reaches the card and not the
  // incomplete-payload question. The point of this test is the card, not the field list.
  const required = ((writeTool.inputSchema as { required?: string[] } | undefined)?.required ?? []);
  const filled = Object.fromEntries(required.map((field) => [field, "x"]));
  const doorTool = capabilityDoorTool();
  let executed: string[] = [];
  const decisions = [
    { action: "tool" as const, tool: CAPABILITY_DOOR_TOOL, input: { family: "gmail" } },
    { action: "tool" as const, tool: writeTool.name, input: filled },
  ];
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "ابعت إيميل للبنك" }],
    tools: [doorTool, writeTool],
    maxSteps: 3,
    confirmedWrite: false,
    plan: async () => decisions.shift() ?? { action: "respond", answer: "done" },
    execute: async (tool: string) => {
      executed.push(tool);
      return { ok: true };
    },
  });
  assertEquals(result.status, "needs_confirmation");
  assertEquals(executed, [CAPABILITY_DOOR_TOOL]);
});

Deno.test("what the planner reads after a door call names the tools it can now use", () => {
  const tools = familySkillTools("gmail");
  assert(tools.length > 0, "gmail should have tools behind its door");
  const note = doorOpenedNote("gmail", tools.map((tool) => tool.name));
  for (const tool of tools) assert(note.includes(tool.name), `the note is missing ${tool.name}`);
  assert(note.includes("متقولش إنك عملت حاجة"), "the note must forbid claiming the work before it runs");

  const empty = doorOpenedNote("montage", []);
  assert(empty.includes("مش متاحة"), empty);
});

Deno.test("every family behind the door has at least one runnable skill", () => {
  for (const family of doorNames) {
    assert(familySkillIds(family).length > 0, `${family} has no skills behind the door`);
    assert(familySkillTools(family).length > 0, `${family} has skills but none this build can run`);
  }
});

Deno.test("the route record carries what the decision was made of", () => {
  const decision = resolveRoute({ text: "اقرا آخر إيميل", doorCalls: ["calendar"] });
  const record = routeDecisionRecord(decision, { turn: "abc" });
  assertEquals(record.source, "door");
  assertEquals(record.door, ["calendar"]);
  assertEquals(record.offered, ["calendar"]);
  assertEquals(record.turn, "abc");
  // The sentence is no longer an input to the decision, so the record has no floor to carry: a row that
  // said one existed would be describing a rule that was deleted.
  assertEquals("floor" in record, false);
});

Deno.test("a family already open is not opened twice, and the gate still subtracts", () => {
  const twice = resolveRoute({ text: "", doorCalls: ["gmail", "gmail"] });
  assertEquals(twice.door, ["gmail"]);
  const opened = doorToolsFor(twice).map((tool) => tool.name);
  assert(opened.includes("gmail.list_threads"), opened.join(","));
  assertEquals(new Set(opened).size, opened.length, "a family opened twice put a tool on the surface twice");
  // A skill the capability gate refused stays off the surface even when its family is opened.
  const blocked: AgentTool[] = doorToolsFor(twice, new Set(["gmail.list_threads"]));
  assertEquals(blocked.map((tool) => tool.name).includes("gmail.list_threads"), false);
});

Deno.test("naming a skill the surface does not carry opens its family", () => {
  // v682, eight turns: every turn that called capability.open first passed, and the two that named the
  // skill directly failed - calendar.list_events on «شوف مواعيدي بكرة», task.create on «فكرني بعد عشر
  // دقايق». The menu had just shown the model those ids, so the name is the door call.
  const nothingOpen = resolveRoute({ text: "شوف مواعيدي بكرة" });
  const offSurface = () => false;
  assertEquals(autoOpenFor(nothingOpen, "calendar.list_events", offSurface), { family: "calendar", capped: false });
  assertEquals(autoOpenFor(nothingOpen, "task.create", offSurface), { family: "tasks", capped: false });
  // Already on the surface: nothing to open, and no second door call in the record.
  assertEquals(autoOpenFor(nothingOpen, "calendar.list_events", () => true), { family: null, capped: false });
  // Not a skill this build runs: not the door's business, and the loop's own refusal stands.
  assertEquals(autoOpenFor(nothingOpen, "web.search", offSurface), { family: null, capped: false });
  assertEquals(autoOpenFor(nothingOpen, "nothing.here", offSurface), { family: null, capped: false });
  // A family already open adds nothing.
  const open = resolveRoute({ text: "", doorCalls: ["calendar"] });
  assertEquals(autoOpenFor(open, "calendar.list_events", offSurface), { family: null, capped: false });
});

/** The fields a skill's own schema marks required, filled with a value the schema accepts. */
function filledInput(skillId: string): Record<string, unknown> {
  const spec = getSkill(skillId);
  const out: Record<string, unknown> = {};
  for (const field of spec?.required ?? []) {
    const prop = (spec?.props ?? {})[field] as { enum?: unknown[]; type?: string } | undefined;
    out[field] = prop?.enum?.[0] ?? (prop?.type === "number" ? 1 : "x");
  }
  return out;
}

Deno.test("the two turns v682 failed run without the door, once a named skill opens its family", async () => {
  for (const [sentence, skill, family] of [
    ["شوف مواعيدي بكرة", "calendar.list_events", "calendar"],
    ["فكرني بعد عشر دقايق أشرب مياه", "task.create", "tasks"],
  ] as const) {
    let route = resolveRoute({ text: sentence });
    // The surface index.ts builds: the door, plus whatever the route has opened. It is a function
    // because the loop re-reads it after every decision.
    const surface = () => [capabilityDoorTool(), ...doorToolsFor(route)];
    const decisions = [
      { action: "tool" as const, tool: skill, input: filledInput(skill) },
      { action: "respond" as const, answer: "تمام" },
    ];
    const executed: string[] = [];
    const result = await runAgentLoop({
      messages: [{ role: "user", content: sentence }],
      tools: surface(),
      toolsFor: surface,
      maxSteps: 3,
      plan: async () => decisions.shift() ?? { action: "respond", answer: "تمام" },
      // index.ts's own wiring, one line of it: a named skill opens its family before the decision is
      // checked, and the loop reads the surface again after this callback.
      onDecision: async (decision) => {
        if (decision.action !== "tool") return;
        const opened = autoOpenFor(route, decision.tool, (name) => surface().some((tool) => tool.name === name));
        if (opened.family) route = resolveRoute({ text: sentence, doorCalls: [opened.family] });
      },
      execute: async (tool: string) => {
        executed.push(tool);
        return { ok: true, result: "done" };
      },
      toolWorkRequired: () => true,
    });
    assertEquals(result.status, "completed", `${sentence} did not complete`);
    assertEquals(executed, [skill], `${sentence} did not run ${skill}`);
    assert(route.door.includes(family), `${family} was not opened for ${sentence}`);
  }
});

Deno.test("a named skill does not open a sixth family, and says so instead of logging a call", () => {
  // v682's reviewer, verbatim: three families open, the model named task.create, autoOpenFor answered
  // "tasks", resolveRoute dropped it, the surface did not change, and the row still said door_call.
  // A capped door is a different fact from an opened one and has to read as one.
  const atCap = resolveRoute({ text: "ساعدني", doorCalls: doorNames.slice(0, MAX_DOOR_FAMILIES) });
  assertEquals(atCap.door.length, MAX_DOOR_FAMILIES);
  const capped = autoOpenFor(atCap, "task.create", () => false);
  assertEquals(capped, { family: null, capped: true });
  // One below the cap still opens, and the route takes it.
  const below = resolveRoute({ text: "ساعدني", doorCalls: doorNames.slice(0, MAX_DOOR_FAMILIES - 1) });
  const opened = autoOpenFor(below, "task.create", () => false);
  assertEquals(opened.family, "tasks");
  const after = resolveRoute({ text: "ساعدني", doorCalls: [...below.door, opened.family!] });
  assertEquals(after.dropped, [], "the route dropped a family the door had room for");
  assertEquals(after.door.length, MAX_DOOR_FAMILIES);
});

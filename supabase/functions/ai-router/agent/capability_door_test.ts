// supabase/functions/ai-router/agent/capability_door_test.ts
//
// The two rules of the door, as tests: the floor cannot be closed, and the door cannot run a write.
//
// These are the two ways this change could hurt him. A door that closes what his own words opened is
// the silent miss we are removing, moved one layer down. A door that opens a write family and lets it
// run without the card is a change to his accounts made by a model that was asked a question.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  CAPABILITY_DOOR_TOOL,
  MAX_DOOR_FAMILIES,
  capabilityDoorTool,
  doorFamilyNames,
  doorOpenedNote,
  doorRefusalNote,
  doorToolsFor,
  familyFromDoorInput,
  resolveRoute,
  routeDecisionRecord,
} from "./capability_door.ts";
import { FAMILY_OFFERS, familySkillIds, familySkillTools, floorFamilies, offeredSkillIds, plannerSkillTools } from "./skill_tools.ts";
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

Deno.test("the floor is a floor: a family the words opened cannot be closed by the door", () => {
  const text = "شوف مواعيدي بكرة الصبح";
  const floor = floorFamilies(text);
  assert(floor.includes("calendar"), `the words should open the calendar, got ${floor.join(",")}`);
  // Every shape of door answer, including one for another family and one that names nothing.
  for (const doorCalls of [[], ["gmail"], ["gmail", "github", "documents"], ["nonsense"], ["calendar"]]) {
    const decision = resolveRoute({ text, doorCalls });
    assertEquals(decision.floor, floor);
    for (const family of floor) {
      assert(decision.offered.includes(family), `door calls ${doorCalls.join(",")} closed the floor family ${family}`);
    }
    assert(decision.offered.length >= floor.length);
  }
});

Deno.test("the floor holds for every family in the index, not only the calendar", () => {
  // One sentence per family that its own words open. If a future change makes resolveRoute subtract,
  // this test fails on the family that was subtracted rather than on a comment nobody reads.
  const floorSentences: Record<string, string> = {
    gmail: "اقرا آخر إيميل جالي",
    calendar: "مواعيدي بكرة",
    drive: "دور في الدرايف",
    github: "افتح ريبو smsm-ai",
    writing: "اكتبلي خطاب رسمي",
    study: "لخص لي الفصل التاني",
    cv: "جهزلي سيرة ذاتية",
    content: "اكتبلي بوست عن المنتج",
    design: "اعملي لوجو بسيط",
    site: "اعمل موقع للفكرة دي",
    montage: "عايز مونتاج للفيديو",
    voice: "عايز ملاحظات اجتماع النهاردة",
    goals: "إيه أهدافي؟",
    vault: "اعرض لي المفاتيح في الخزنة",
    company: "إيه حالة شركتي؟",
    invites: "هات لينك الدعوة",
    contributions: "إيه مساهماتي؟",
    documents: "اعمل ملف Word",
    reading: "لخص لي https://example.com/a",
    research: "ابحثلي بعمق عن أسعار الشقق في طنطا",
    media: "اعملي صورة لقطة",
    // Added with the tasks family: the sentence is the patch's own live failure («فكريني بعد عشر
    // دقايق أشرب مياه»), not an invented one. The map exists to prove every family in the index has
    // a floor sentence; a family with no entry is the map being incomplete, not the test being wrong.
    tasks: "فكريني بعد عشر دقايق أشرب مياه",
  };
  for (const family of doorNames) {
    const text = floorSentences[family];
    assert(typeof text === "string", `no floor sentence for ${family}`);
    const floor = floorFamilies(text);
    assert(floor.includes(family), `the words should open ${family} from "${text}", got ${floor.join(",")}`);
    const decision = resolveRoute({ text, doorCalls: ["github", "company", "vault"] });
    assert(decision.offered.includes(family), `the door closed ${family}`);
  }
});

Deno.test("«من حساب <handle>» reaches GitHub, and a bank account does not", () => {
  // 14 Dec: «اقرا الملف من حساب eslammohamedk123450-netizen» opened documents only, so no GitHub tool
  // was on the surface and nothing in the turn could read the file. The rule is the shape - a handle
  // after «حساب» - not the word, because the word is how the filter he hates gets rebuilt.
  for (const text of [
    "اقرا الملف من حساب eslammohamedk123450-netizen",
    "هات لي الملفات من حساب smsm-ai",
    "اقرا ملف README.md من ريبو smsm-ai",
    "هات محتوى ملف package.json من المستودع بتاعي",
  ]) {
    const floor = floorFamilies(text);
    assert(floor.includes("github"), `"${text}" should reach github, got ${floor.join(",")}`);
  }
  // The same word about money is not a repository and must not open one.
  for (const text of [
    "حوّل لي كشف حساب البنك لملف pdf",
    "ابعتلي رصيد حساب البنك pdf",
    "فاتورة حساب الكهربا",
    "عايز ملخص حساب الشهر",
  ]) {
    const floor = floorFamilies(text);
    assert(!floor.includes("github"), `"${text}" opened github: ${floor.join(",")}`);
  }
});

Deno.test("a file named inside a repository is offered one reader, not two", () => {
  // «اقرا ملف README.md من ريبو smsm-ai» used to offer documents.read beside github.read_file. Both
  // cannot be right, and the model picking the document reader fails on a file that lives in a repo.
  // Same rule as the web.search ambiguity one layer down: never offer two tools that cannot both win.
  for (const text of [
    "اقرا ملف README.md من ريبو smsm-ai",
    "هات محتوى ملف package.json من المستودع بتاعي",
    "لخص لي المستند اللي في الريبو",
    "اقرا الملف من حساب eslammohamedk123450-netizen",
  ]) {
    const floor = floorFamilies(text);
    assert(floor.includes("github"), `"${text}" lost github: ${floor.join(",")}`);
    assert(!floor.includes("documents"), `"${text}" still offers the document reader: ${floor.join(",")}`);
    const offered = resolveRoute({ text }).offered;
    assert(!offered.includes("documents"), `the surface still carries documents for "${text}"`);
  }
  // Making a document is the one case where both families are the right answer.
  const made = floorFamilies("اعمل لي مستند عن الريبو بتاعي");
  assert(made.includes("documents") && made.includes("github"), `got ${made.join(",")}`);
});

Deno.test("a depth word opens the research family, the word «ابحث» does not", () => {
  // `web.search` is one call and already works; `research.deep_search` spends a search call and then
  // opens pages, so the family opens on the depth words only and every quick search keeps the cheap
  // path. Its spend is bounded by DEEP_SEARCH_MAX_PAGES, held by a test in the skill's own file.
  for (const text of [
    "ابحثلي بعمق عن أسعار الشقق في طنطا",
    "اعمل بحث معمق عن أفضل شركات الشحن",
    "عايز بحث شامل بمصادر عن الذكاء الاصطناعي في التعليم",
    "deep research on EV prices in Egypt",
  ]) {
    const floor = floorFamilies(text);
    assert(floor.includes("research"), `"${text}" should open research, got ${floor.join(",")}`);
    assert(resolveRoute({ text }).offered.includes("research"), `the surface lost research for "${text}"`);
    assert(familySkillTools("research").some((tool) => tool.name === "research.deep_search"), "the family has no runnable skill");
  }
  for (const text of [
    "ابحث عن آخر أخبار الذهب",
    "ابحث لي عن فندق في القاهرة بكرة",
    "ابحث في ريبو smsm-ai عن loop guard",
    "ابحث في الدرايف عن العقد",
  ]) {
    assert(!floorFamilies(text).includes("research"), `"${text}" opened the deep path`);
  }
  assert(floorFamilies("ابحث في ريبو smsm-ai عن loop guard").includes("github"));
});

Deno.test("the door adds families and records what it could not open", () => {
  const decision = resolveRoute({ text: "مين آخر واحد كاتبلي؟", doorCalls: ["gmail", "nonsense", "gmail"] });
  assertEquals(decision.floor, []);
  assertEquals(decision.door, ["gmail"]);
  assertEquals(decision.offered, ["gmail"]);
  assertEquals(decision.refused, ["nonsense"]);
  assertEquals(decision.source, "door");
  const refusal = doorRefusalNote(decision.refused);
  assert(refusal.includes("nonsense"));
  assert(refusal.includes("gmail"));

  const both = resolveRoute({ text: "اقرا آخر إيميل", doorCalls: ["calendar"] });
  assertEquals(both.source, "floor+door");
  assertEquals(both.offered, ["gmail", "calendar"]);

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
  assertEquals(record.source, "floor+door");
  assertEquals(record.floor, ["gmail"]);
  assertEquals(record.door, ["calendar"]);
  assertEquals(record.turn, "abc");
});

Deno.test("the door's tools never duplicate what the words already offered", () => {
  const text = "اقرا آخر إيميل";
  const floorTools = plannerSkillTools(text).map((tool) => tool.name);
  const decision = resolveRoute({ text, doorCalls: ["gmail"] });
  // The door call for a family the floor already opened adds nothing to open again.
  assertEquals(decision.door, []);
  const extra = doorToolsFor(decision).map((tool) => tool.name);
  assertEquals(extra, []);
  assert(floorTools.includes("gmail.list_threads"), floorTools.join(","));
  // And a family the words missed does add its tools, without losing the floor's.
  const missed = resolveRoute({ text: "مين آخر واحد كاتبلي؟", doorCalls: ["calendar"] });
  const opened = doorToolsFor(missed).map((tool) => tool.name);
  assert(opened.includes("calendar.list_events"), opened.join(","));
  const blocked: AgentTool[] = doorToolsFor(missed, new Set(["calendar.list_events"]));
  assertEquals(blocked.map((tool) => tool.name).includes("calendar.list_events"), false);
});

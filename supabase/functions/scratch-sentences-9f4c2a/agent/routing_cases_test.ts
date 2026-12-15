// supabase/functions/ai-router/agent/routing_cases_test.ts
//
// The contract the owner asked for: the same request, in his phrasing, in a different Arabic
// phrasing, and in English, must open the same capability. This file is that contract, checked.
//
// It also protects the two things that quietly rot: a skill id renamed behind a door (the case fails
// on the id, not in production), and a family that loses its door and becomes reachable only through
// words somebody happened to list.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { ROUTING_CASES, acceptanceCases, type RoutingCase } from "./routing_cases.ts";
import { CAPABILITY_DOOR_TOOL, capabilityDoorTool, doorFamilyNames, resolveRoute } from "./capability_door.ts";
import { familySkillTools, floorFamilies, plannerSkillTools } from "./skill_tools.ts";

const families = doorFamilyNames();
const caseById = new Map(ROUTING_CASES.map((entry) => [entry.id, entry]));

function offeredToolNames(entry: RoutingCase): string[] {
  const decision = resolveRoute({ text: entry.text, doorCalls: [entry.family] });
  return familySkillTools(entry.family).map((tool) => tool.name).filter((name) => name.length > 0) &&
    decision.offered.includes(entry.family)
    ? familySkillTools(entry.family).map((tool) => tool.name)
    : [];
}

Deno.test("his three sentences come first and open the mailbox", () => {
  const acceptance = acceptanceCases();
  assertEquals(acceptance.length, 3);
  assertEquals(ROUTING_CASES.slice(0, 3).map((entry) => entry.id), acceptance.map((entry) => entry.id));
  for (const entry of acceptance) {
    assertEquals(entry.family, "gmail", `${entry.id} must open the mailbox`);
    assertEquals(entry.skill, "gmail.list_threads");
    const decision = resolveRoute({ text: entry.text });
    assert(decision.offered.includes("gmail"), `${entry.id} opened ${decision.offered.join(",") || "nothing"}`);
    assert(
      familySkillTools("gmail").some((tool) => tool.name === "gmail.list_threads"),
      "gmail.list_threads is not runnable in this build",
    );
  }
});

Deno.test("every case reaches its family, and the carrier is the half that actually carries it", () => {
  for (const entry of ROUTING_CASES) {
    assert(families.includes(entry.family), `${entry.id}: ${entry.family} is not a door family`);
    const floor = floorFamilies(entry.text);
    const decision = resolveRoute({ text: entry.text, doorCalls: [entry.family] });
    assert(decision.offered.includes(entry.family), `${entry.id}: ${entry.family} was not offered`);
    if (entry.carrier === "floor") {
      assert(
        floor.includes(entry.family),
        `${entry.id}: expected the words to open ${entry.family}, and they opened ${floor.join(",") || "nothing"}`,
      );
    } else {
      assert(
        !floor.includes(entry.family),
        `${entry.id}: this case is meant to test the door, but the words now open ${entry.family} on their own`,
      );
    }
    const tools = familySkillTools(entry.family).map((tool) => tool.name);
    assert(tools.includes(entry.skill), `${entry.id}: ${entry.skill} is not behind the ${entry.family} door`);
    assert(offeredToolNames(entry).includes(entry.skill), `${entry.id}: the skill is not offered once the door opens`);
  }
});

Deno.test("every family has a case the words miss, so no family depends on a word list alone", () => {
  for (const family of families) {
    const doorCases = ROUTING_CASES.filter((entry) => entry.family === family && entry.carrier === "door");
    assert(doorCases.length > 0, `${family} has no door case: its only way in is the word list`);
  }
});

Deno.test("every family is covered in three forms, and at least one of them is English", () => {
  for (const family of families) {
    const entries = ROUTING_CASES.filter((entry) => entry.family === family);
    assert(entries.length >= 3, `${family} has ${entries.length} case(s), expected three forms`);
    const english = entries.filter((entry) => /[A-Za-z]{3,}/.test(entry.text));
    assert(english.length >= 1, `${family} has no English form`);
  }
});

Deno.test("the door is the only tool that carries the index, and it is on every surface", () => {
  const tool = capabilityDoorTool();
  assertEquals(tool.name, CAPABILITY_DOOR_TOOL);
  assertEquals(tool.available, true);
  const schema = tool.inputSchema as { properties: { family: { enum: string[] } } };
  for (const family of families) {
    assert(schema.properties.family.enum.includes(family), `the door cannot open ${family}`);
    assert(tool.description.includes(family), `the door does not name ${family} to the planner`);
  }
});

Deno.test("case ids are unique and every acceptance case is also a routing case", () => {
  assertEquals(new Set(ROUTING_CASES.map((entry) => entry.id)).size, ROUTING_CASES.length);
  for (const entry of acceptanceCases()) assert(caseById.has(entry.id), `${entry.id} is not in ROUTING_CASES`);
});

Deno.test("the mode decision and the offered tools cannot disagree", () => {
  // The turn enters the tool loop because the words opened a family, and the loop is offered that
  // family's skills because the same words opened it. One predicate answers both, so a message can no
  // longer be answered in plain chat while a skill it asked for sits unreachable, and it can no longer
  // enter the loop with nothing to call.
  const corpus = [
    ...ROUTING_CASES.map((entry) => entry.text),
    "ازيك عامل ايه النهاردة",
    "إيه رأيك في الفيلم اللي اتكلمنا عنه",
    "احكيلي نكتة",
    "مين رئيس مصر",
    "لخص لي الفصل التاني",
    "اشرحلي الحتة دي",
    "أنا مشغول بكرة؟",
    "عايز فيديو ترويجي للمنتج",
    "اعملي بانر للحملة",
    "جهزلي مسودة",
    "اعملي هوية بصرية للمشروع",
    "عايز خطة تصوير للتراي",
    "am I free tomorrow",
    "summarise this chapter for me",
  ];
  for (const text of corpus) {
    const opened = floorFamilies(text).length > 0;
    const offered = plannerSkillTools(text).length > 0;
    assertEquals(opened, offered, `"${text}": opened a family=${opened}, offered tools=${offered}`);
  }
});

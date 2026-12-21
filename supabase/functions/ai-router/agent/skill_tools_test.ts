// supabase/functions/ai-router/agent/skill_tools_test.ts
//
// The allow-list and the door's menu, held against the registry the executor runs.
//
// The word lists that decided which skills a sentence was offered are gone: the surface carries the
// door, and a family arrives when the model names it. What is left in this module is the table (which
// family holds which skill), the allow-list (what this build may run at all) and the lines the
// plain-chat prompt shows. Every offer is checked against the registry, because an offered name the
// executor cannot run is a dead end the person reads as a failure.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  chatSkillsIndex,
  doorFamilyNames,
  FAMILY_OFFERS,
  FAMILY_SUMMARY,
  familySkillIds,
  familySkillTools,
  FREE_SKILLS,
  MEDIA_SKILLS,
  offeredSkillIds,
  freeSkillIds,
  opensFamilyDoor,
  SKILL_STEP_LABELS,
  skillTool,
  turnFeatureFor,
} from "./skill_tools.ts";
import { METERED_SKILLS, billingModeFor, decideSkillGate } from "../../_shared/skill_cost_gate.ts";
import { isSkillTool, getSkill } from "../skills/registry.ts";

Deno.test("every offered name is a skill the dispatcher will actually run", () => {
  assertEquals(freeSkillIds().length, FREE_SKILLS.length);
  for (const id of offeredSkillIds()) {
    assertEquals(isSkillTool(id), true, `${id} would be offered but the executor cannot run it`);
    assert(getSkill(id) !== null, `${id} has no spec`);
  }
  for (const id of MEDIA_SKILLS) {
    assertEquals(isSkillTool(id), true, `${id} would be offered but the executor cannot run it`);
  }
});

Deno.test("a metered skill behind a door is refused by the cost gate, not hidden from it", () => {
  // The rule is the owner's - a metered skill never runs in free mode - and the place that enforces it
  // is the gate at the moment the skill runs, with a sentence the person is meant to read. Hiding a
  // metered skill from the door is a second copy of the same rule, and the copy is what shipped a
  // surface with 103 skills nobody could reach (21 Dec, v680). So: every id a family names is runnable,
  // and every metered one is refused by the gate itself.
  assert(Object.keys(METERED_SKILLS).length > 0, "no metered skill in the gate's table");
  let meteredReachable = 0;
  for (const family of doorFamilyNames()) {
    for (const id of familySkillIds(family)) {
      assertEquals(isSkillTool(id), true, `${family} offers ${id}, which the executor cannot run`);
      if (billingModeFor(id) === "flat") {
        assertEquals(decideSkillGate("free", id).allowed, true, `${id} is flat and the gate refuses it in free mode`);
        continue;
      }
      meteredReachable += 1;
      const answer = decideSkillGate("free", id);
      assertEquals(answer.allowed, false, `${id} is metered and the gate would let it run in free mode`);
      assert((answer.reasonAr ?? "").length > 10, `${id} is refused with no sentence to show`);
    }
  }
  assert(meteredReachable > 0, "no metered skill is reachable, so this test proves nothing about the gate");
});

Deno.test("each offered tool carries a real schema and a step label the panel can show", () => {
  for (const id of offeredSkillIds()) {
    const skill = getSkill(id);
    assert(skill, `${id} has no spec`);
    const tool = skillTool(skill!);
    const schema = tool.inputSchema as { type?: string; properties?: Record<string, unknown>; required?: string[] };
    assertEquals(schema.type, "object");
    // A skill that takes nothing carries no properties, and that is a real shape (goals.list). What must
    // never happen is a required field the schema does not declare: the planner is told to fill it and
    // has nowhere to put it.
    for (const field of schema.required ?? []) {
      assert(Object.keys(schema.properties ?? {}).includes(field), `${tool.name} requires ${field} with no property`);
    }
    const label = SKILL_STEP_LABELS[tool.name];
    assert(typeof label === "string" && label.length > 0, `${tool.name} has no step label`);
  }
  // The door is a step the person sees too.
  assert(typeof SKILL_STEP_LABELS["capability.open"] === "string", "the door has no step label");
});

Deno.test("every family in the index has a line, and every line names a family", () => {
  const index = chatSkillsIndex();
  for (const family of doorFamilyNames()) {
    assert(FAMILY_SUMMARY[family], `${family} has no line in the chat index`);
    assert(index.includes(FAMILY_SUMMARY[family]), `${family}'s line is missing from the index`);
  }
  // The requests that failed on 14 Dec are the ones the index has to make reachable.
  assert(index.includes("مواعيدك"), "the calendar line is missing");
  assert(index.includes("جيت هاب"), "the GitHub line is missing");
  assert(index.includes("ملف نصي"), "the plain-text file is missing");
  assert(index.includes("متقولش «مش قادرة»"), "the index does not forbid the refusal it replaces");
});

Deno.test("skill_tools: the door words open a family, a bare link does not", () => {
  // The two sentences the rule exists for: one contributes, one orders the company to send a link.
  // This is the link pre-route's guard, not the skill route: a bare link keeps the page read, and a
  // turn that names a family can still read the page from inside the skill that wants it.
  assert(opensFamilyDoor("ساهم بيه https://raw.githubusercontent.com/eslam/skills/main/skills/hello.md"));
  assert(opensFamilyDoor("ابعت اللينك ده لشركتي https://example.com/x"));
  assertEquals(opensFamilyDoor("https://openai.com/news"), false);
  assertEquals(opensFamilyDoor("لخص لي https://openai.com/news"), true);
  assertEquals(opensFamilyDoor(""), false);
});

Deno.test("a reminder is still tagged as its own family and still opens the door", () => {
  // Measured on the live build on 15 Dec: the family was in the registry and missing from
  // FAMILY_OFFERS, so «فكريني بعد عشر دقايق أشرب مياه» was answered with advice to open a reminders
  // app. The tag decides which memories load, and the door words decide the link pre-route; both still
  // read this table, so both still have to name the family.
  const reminder = "فكريني بعد عشر دقايق أشرب مياه";
  assertEquals(turnFeatureFor(reminder), "tasks");
  assertEquals(opensFamilyDoor(reminder), true);
  assertEquals(turnFeatureFor("ازيك"), null);
  assert(familySkillIds("tasks").length > 0, "the tasks family has no skills behind its door");
});

Deno.test("the vault's three skills are behind its door, and asking for a secret stops at a card", () => {
  const tools = familySkillTools("vault");
  const link = tools.find((tool) => tool.name === "vault.request_secret");
  // A link is a capability: it writes one expiring row and hands back a url that can put a secret into
  // the person's vault, so the loop stops at a preview before it mints anything.
  assert(link, "the vault door must carry vault.request_secret");
  assertEquals(link!.requiresApproval, true, "asking for a secret must stop for a confirmation");
  assertEquals(link!.effect, "write");
  assertEquals(FAMILY_OFFERS.vault.skills.length, 3);
  for (const id of FAMILY_OFFERS.vault.skills) {
    assert(isSkillTool(id), `${id} is offered but the registry cannot run it`);
    assert(offeredSkillIds().includes(id), `${id} is not runnable`);
    assert(getSkill(id) !== null, `${id} is not registered`);
  }
});

Deno.test("the document builder takes a format and does not require a title", () => {
  // «ملف نصي» used to offer Word and PDF only, so the model asked which format he wanted and no file
  // was written (14 Dec). The builder takes format: txt|md|docx and the title has a default.
  const word = familySkillTools("documents").find((tool) => tool.name === "document.word");
  assert(word, "the documents door must carry document.word");
  const schema = word!.inputSchema as { required?: string[]; properties?: Record<string, unknown> };
  assertEquals(schema.required?.includes("content"), true);
  assertEquals(schema.required?.includes("title"), false, "a title must not be required to write a file");
  const format = schema.properties?.format as { enum?: string[] } | undefined;
  assertEquals(format?.enum?.includes("txt"), true);
});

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
  OFFERED_SKILLS,
  offeredSkillIds,
  freeSkillIds,
  opensFamilyDoor,
  SKILL_STEP_LABELS,
  skillTool,
  turnFeatureFor,
} from "./skill_tools.ts";
import { METERED_SKILLS, billingModeFor } from "../../_shared/skill_cost_gate.ts";
import { isSkillTool, getSkill } from "../skills/registry.ts";

Deno.test("every offered name is a skill the dispatcher will actually run", () => {
  assertEquals(freeSkillIds().length, FREE_SKILLS.length);
  for (const id of offeredSkillIds()) {
    assertEquals(isSkillTool(id), true, `${id} would be offered but the executor cannot run it`);
    assert(getSkill(id) !== null, `${id} has no spec`);
    assert(OFFERED_SKILLS.includes(id), `${id} is not in the allow-list`);
  }
  for (const id of MEDIA_SKILLS) {
    assertEquals(isSkillTool(id), true, `${id} would be offered but the executor cannot run it`);
  }
});

Deno.test("no family door opens a skill that spends, or one that is not ready", () => {
  const offered = new Set(offeredSkillIds());
  for (const family of doorFamilyNames()) {
    for (const id of familySkillIds(family)) {
      assert(offered.has(id), `${family} offers ${id}, which is not offered at all`);
      assertEquals(isSkillTool(id), true, `${family} offers ${id}, which the executor cannot run`);
      // One source of truth for what is metered: the gate's own table, which mirrors
      // `skill_billing_modes` in the database. A family door may offer only what the gate calls flat,
      // because a metered skill behind a door is refused at run time with a sentence about a plan.
      assertEquals(billingModeFor(id), "flat", `${family} offers the metered ${id}`);
    }
  }
  // The gate's table is not empty, or the assertion above proves nothing.
  assert(Object.keys(METERED_SKILLS).length > 0, "no metered skill in the gate's table");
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

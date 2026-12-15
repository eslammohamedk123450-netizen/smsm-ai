// supabase/functions/ai-router/agent/subfamily_test.ts
//
// A sub-family narrows a door without losing a tool.
//
// The reason a family gets split is size: gmail is twenty-two tools and, in Arabic, 15,464 bytes of
// definition, which does not fit beside the capability door and the conversation inside the planner's
// input ceiling. The wrong ways to fix that are to trim the family, to give one tool an exception, or
// to hide the rest. The right way is a field, and this file is what keeps the field honest: every tool
// of a split family is in exactly one part, the parts add back up to the whole, and the door still
// answers when it is asked for the family as a whole.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { SKILLS } from "../skills/registry.ts";
import { doorKeyFor, familySkillIds, familySkillTools, subfamilyGroups } from "./skill_tools.ts";

/** Every family that declares sub-families, discovered rather than listed. */
const splitFamilies = [...new Set(SKILLS.filter((skill) => String(skill.subfamily ?? "").trim()).map((skill) => skill.family))];

Deno.test("at least one family is split, or this file proves nothing", () => {
  assert(splitFamilies.length > 0, "no family declares a sub-family");
});

Deno.test("the parts of a split family add back up to the whole, with nothing lost and nothing twice", () => {
  for (const family of splitFamilies) {
    const whole = SKILLS.filter((skill) => skill.family === family).map((skill) => skill.id).sort();
    const groups = subfamilyGroups(family);
    assert(groups.length > 1, `${family} declares a sub-family but only one part`);
    const fromParts = groups.flatMap((group) => group.ids).sort();
    assertEquals(fromParts, whole, `${family}: the parts do not add back up to the family`);
    assertEquals(new Set(fromParts).size, fromParts.length, `${family}: a tool is in two parts`);
    for (const group of groups) {
      assert(group.ids.length > 0, `${group.key} is an empty part`);
      assert(group.key.startsWith(`${family}.`), `${group.key} is not keyed under ${family}`);
    }
  }
});

Deno.test("the family key still answers with every tool, so naming the whole family loses nothing", () => {
  for (const family of splitFamilies) {
    const whole = SKILLS.filter((skill) => skill.family === family).map((skill) => skill.id).sort();
    assertEquals(familySkillIds(family).sort(), whole, `${family} no longer answers with its whole self`);
    for (const group of subfamilyGroups(family)) {
      assertEquals(familySkillIds(group.key).sort(), [...group.ids].sort(), `${group.key} answers with the wrong tools`);
    }
  }
});

Deno.test("a skill that declares no sub-family keeps its own family as its door key", () => {
  const plain = SKILLS.find((skill) => !String(skill.subfamily ?? "").trim());
  assert(plain, "every skill declares a sub-family, so this test cannot check the default");
  assertEquals(doorKeyFor(plain!), plain!.family);
});

Deno.test("gmail is split by object, and each part is small enough to carry beside the door", () => {
  // The size is measured on the registry, not on what a door happens to offer: what makes a family
  // too large is its tool definitions, and that is a property of the skills, not of the gate.
  const groups = subfamilyGroups("gmail");
  assertEquals(groups.map((group) => group.key).sort(), ["gmail.action", "gmail.draft", "gmail.read", "gmail.search"]);
  const bytesOf = (ids: string[]) =>
    ids.reduce((total, id) => {
      const skill = SKILLS.find((entry) => entry.id === id);
      return total + (skill ? JSON.stringify({ name: skill.id, description: skill.description, parameters: { properties: skill.props, required: skill.required } }).length : 0);
    }, 0);
  const whole = SKILLS.filter((skill) => skill.family === "gmail").map((skill) => skill.id);
  for (const group of groups) {
    const bytes = bytesOf(group.ids);
    assert(bytes < 6000, `${group.key} is ${bytes} bytes, too large to carry beside the door`);
    assert(bytes > 0, `${group.key} carries nothing`);
  }
  assert(bytesOf(whole) > 6000, "the family as a whole is small enough that the split is not needed");
});

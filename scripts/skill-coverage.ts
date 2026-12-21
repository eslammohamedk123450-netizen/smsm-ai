// How much of the skill registry the planner can actually reach.
//
// Measured 21 Dec, on the modules themselves: the registry holds 195 verified skills, the door's menu
// names 92, the family lists name the same 92, and 103 verified skills are in neither - so a turn that
// needs one of them has no tool for it and no menu entry to ask for. The commit that shipped it said
// "every skill this build can run is named in the door's menu". It was not true, and it was live for
// two minutes before anyone read the number.
//
// A number like that belongs in front of the person publishing, not in a review that happens after.
// So this prints four counts and the uncovered ids, and it is run before every ai-router publish. It
// never fails the publish on its own: the guard is skill_coverage_test.ts, which is red until the
// registry and the door agree. A report and a gate are two different jobs.
//
// Usage: deno run --allow-read --allow-env scripts/skill-coverage.ts [--strict]
//   --strict  exit 1 when anything is uncovered (for a caller that wants the gate behaviour)

import { SKILLS, isSkillTool } from "../supabase/functions/ai-router/skills/registry.ts";
import { doorFamilyNames, familySkillIds, offeredSkillIds } from "../supabase/functions/ai-router/agent/skill_tools.ts";

export type SkillCoverage = {
  registry: string[];
  offered: string[];
  inFamilies: string[];
  uncovered: string[];
};

/** The counts, computed the same way the test asserts them. */
export function skillCoverage(): SkillCoverage {
  const skills = (Array.isArray(SKILLS) ? SKILLS : Object.values(SKILLS)) as Array<{ id?: unknown }>;
  const registry = skills.map((skill) => String(skill?.id ?? "")).filter((id) => id.length > 0 && isSkillTool(id)).sort();
  const offered = [...offeredSkillIds()].sort();
  const inFamilies = [...new Set(doorFamilyNames().flatMap((family) => familySkillIds(family)))].sort();
  const reachable = new Set([...offered, ...inFamilies]);
  return { registry, offered, inFamilies, uncovered: registry.filter((id) => !reachable.has(id)) };
}

if (import.meta.main) {
  const { registry, offered, inFamilies, uncovered } = skillCoverage();
  console.log(
    `skill coverage: registry ${registry.length}, offered by the door ${offered.length}, in a family ${inFamilies.length}, ` +
      `unreachable ${uncovered.length}`,
  );
  if (uncovered.length > 0) {
    console.log(`  unreachable: ${uncovered.slice(0, 20).join(", ")}${uncovered.length > 20 ? `, and ${uncovered.length - 20} more` : ""}`);
  }
  if (process.argv.includes("--strict") && uncovered.length > 0) process.exit(1);
}

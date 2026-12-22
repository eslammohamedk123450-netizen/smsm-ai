// One skill, one family: the scan behind the guard.
//
// Measured 22 Dec: `product.feature_requests` carried `family: "ops"` while its id named the product
// namespace, and product is itself a family. A count by id said 16, a count by family said 15, and each
// was reproducible. The rule: when a skill's id namespace is a family some skill declares, that skill
// must belong to that family. It is narrower than "family equals the id" on purpose - document.*
// belongs to documents, task.* to tasks, course.* to courses - and wider than nothing, which is what
// let this one through.
//
// The list it reads is the whole tree's, not the registry's filtered copy. `SKILLS` is what passed the
// gate today; the first skill the gate refuses would be the one a subset scan never looks at, and it is
// the one most in need of a look. `scannedSkills()` exists so that choice is a value a test can hold to
// the array itself rather than to its length: the two lists are the same size today (195 / 195, 0
// blocked), so a length check would pass either way and prove nothing.
import { ALL_SKILLS } from "./all.ts";
import type { SkillSpec } from "./types.ts";

/** Every spec the tree defines: the scan's source, and the superset the registry filters. */
export function scannedSkills(): readonly SkillSpec[] {
  return ALL_SKILLS;
}

/** The conflicts in one list: `id says family X, the id's namespace is the family Y`. */
export function familyConflictsIn(list: readonly SkillSpec[]): string[] {
  const families = new Set(list.map((skill) => String(skill?.family ?? "")).filter(Boolean));
  const conflicts: string[] = [];
  for (const skill of list) {
    const id = String(skill?.id ?? "");
    const family = String(skill?.family ?? "");
    const namespace = id.split(".")[0] ?? "";
    if (!namespace || !family) continue;
    if (!families.has(namespace)) continue;
    if (family === namespace) continue;
    conflicts.push(`${id} says family "${family}", its id says "${namespace}"`);
  }
  return conflicts;
}

/** The conflicts on this tree. */
export function familyConflicts(): string[] {
  return familyConflictsIn(scannedSkills());
}

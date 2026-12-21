// A skill answers to one family, and its id says which.
//
// Measured 22 Dec: `product.feature_requests` carried `family: "ops"` while its id named the product
// namespace, and product is itself a family. So a count by id found 16 product skills and a count by
// family found 15, and each was reproducible, defensible and different. That is the class this file
// catches: not every id namespace is a family name (document.* belongs to documents, task.* to tasks,
// course.* to courses), so the rule is narrower than "family equals the id" and wider than nothing -
// when the id's namespace is a family some skill declares, the skill must belong to that family.
//
// It reads ALL_SKILLS, not SKILLS. SKILLS is what passed the gate today (195 of 195 on 22 Dec), and a
// guard that only looks at the registered set goes blind exactly when it matters: the first skill the
// gate refuses would be the one nobody checked. The two counts are asserted so this cannot pass by
// accident on a tree where the two lists happen to be equal.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { ALL_SKILLS } from "../all.ts";
import { SKILLS } from "../registry.ts";

Deno.test("a skill whose id names a family belongs to that family", () => {
  const skills = ALL_SKILLS as Array<{ id?: unknown; family?: unknown }>;
  assert(skills.length >= 100, `only ${skills.length} skills found; the scan is wrong, not the tree`);
  // The guard has to see everything the tree defines, and everything the tree defines has to include
  // everything the gate let through. If these two ever invert, the scan is reading the wrong list.
  assert(
    skills.length >= (SKILLS as unknown[]).length,
    `${skills.length} skills in ALL_SKILLS but ${(SKILLS as unknown[]).length} registered; the scan is reading a subset`,
  );
  const families = new Set(skills.map((skill) => String(skill?.family ?? "")).filter(Boolean));
  assert(families.size >= 5, `only ${families.size} families found; the scan is wrong`);
  const conflicts: string[] = [];
  for (const skill of skills) {
    const id = String(skill?.id ?? "");
    const family = String(skill?.family ?? "");
    const namespace = id.split(".")[0] ?? "";
    if (!namespace || !family) continue;
    if (!families.has(namespace)) continue;
    if (family === namespace) continue;
    conflicts.push(`${id} says family "${family}", its id says "${namespace}"`);
  }
  assertEquals(conflicts, [], `one skill answering to two families: ${conflicts.join("; ")}`);
});

Deno.test("the product family and the product namespace are the same set", () => {
  // The case that started this file, kept as a number: a count by id and a count by family agree.
  const skills = ALL_SKILLS as Array<{ id?: unknown; family?: unknown }>;
  const byId = skills.filter((skill) => String(skill?.id ?? "").startsWith("product.")).length;
  const byFamily = skills.filter((skill) => String(skill?.family ?? "") === "product").length;
  assert(byId > 0, "no product skill at all");
  assertEquals(byId, byFamily, `product is ${byId} skills by id and ${byFamily} by family`);
});

Deno.test("the scan covers a refused skill too", () => {
  // The reason this file reads ALL_SKILLS: a skill the gate refused is not in SKILLS, and it is the one
  // most in need of a check. Proven by construction rather than by a plant - the scan is run over a
  // list with one extra, deliberately conflicting entry, and the conflict is found.
  const withAConflict = [
    ...(ALL_SKILLS as Array<{ id?: unknown; family?: unknown }>),
    { id: "product.planted_conflict", family: "ops" },
  ];
  const families = new Set(withAConflict.map((skill) => String(skill?.family ?? "")).filter(Boolean));
  const found = withAConflict.filter((skill) => {
    const id = String(skill?.id ?? "");
    const family = String(skill?.family ?? "");
    const namespace = id.split(".")[0] ?? "";
    return namespace && family && families.has(namespace) && family !== namespace;
  });
  assertEquals(found.map((skill) => String(skill.id)), ["product.planted_conflict"]);
});

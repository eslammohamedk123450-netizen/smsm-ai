// A skill answers to one family, and its id says which.
//
// Measured 22 Dec: `product.feature_requests` carried `family: "ops"` while its id named the product
// namespace, and product is itself a family. So a count by id found 16 product skills and a count by
// family found 15, and each was reproducible, defensible and different. That is the class this file
// catches: not every id namespace is a family name (document.* belongs to documents, task.* to tasks,
// course.* to courses), so the rule is narrower than "family equals the id" and wider than nothing -
// when the id's namespace is a family some skill declares, the skill must belong to that family.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { SKILLS } from "../registry.ts";

Deno.test("a skill whose id names a family belongs to that family", () => {
  const skills = SKILLS as Array<{ id?: unknown; family?: unknown }>;
  assert(skills.length >= 100, `only ${skills.length} skills found; the scan is wrong, not the tree`);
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
  const skills = SKILLS as Array<{ id?: unknown; family?: unknown }>;
  const byId = skills.filter((skill) => String(skill?.id ?? "").startsWith("product.")).length;
  const byFamily = skills.filter((skill) => String(skill?.family ?? "") === "product").length;
  assert(byId > 0, "no product skill at all");
  assertEquals(byId, byFamily, `product is ${byId} skills by id and ${byFamily} by family`);
});

// A skill answers to one family, and its id says which.
//
// The rule and the scan live in ../family_conflicts.ts; this file holds them to the tree. It reads the
// scan's source by identity, not by size: `ALL_SKILLS` and `SKILLS` are the same length today (195 /
// 195, 0 blocked), so a length check would pass whether the scan read the whole tree or only the
// registered part - which is how the first version of this guard stayed green when the source was
// swapped back to `SKILLS`.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { ALL_SKILLS } from "../all.ts";
import { SKILLS } from "../registry.ts";
import { familyConflicts, familyConflictsIn, scannedSkills } from "../family_conflicts.ts";

Deno.test("the scan reads every spec the tree defines, not the registry's filtered copy", () => {
  // Identity, not length: swapping `ALL_SKILLS` for `SKILLS` in the scan keeps every count the same and
  // makes the guard blind to the first refused skill. This assertion is what makes that swap fail.
  assert(scannedSkills() === ALL_SKILLS, "the scan reads something other than the tree's full list");
  assert(
    (SKILLS as unknown[]) !== (ALL_SKILLS as unknown[]),
    "the registry's list is the tree's list, so this check cannot tell them apart",
  );
  assert((ALL_SKILLS as unknown[]).length >= (SKILLS as unknown[]).length, "the registry is larger than the tree");
  assert((ALL_SKILLS as unknown[]).length >= 100, `only ${(ALL_SKILLS as unknown[]).length} skills; the scan is wrong`);
});

Deno.test("no skill on this tree answers to two families", () => {
  const conflicts = familyConflicts();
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

Deno.test("the scan finds a planted conflict, by name", () => {
  // The same function the tree runs, over the tree's own list plus one entry: not a rule written a
  // second time in a test, which is what the first version did and why it could not fail.
  const planted = { id: "product.planted_conflict", family: "ops" } as unknown as (typeof ALL_SKILLS)[number];
  const found = familyConflictsIn([...(ALL_SKILLS as readonly (typeof ALL_SKILLS)[number][]), planted]);
  assertEquals(found.length, 1, `expected one conflict, got ${found.length}: ${found.join("; ")}`);
  assert(found[0].startsWith("product.planted_conflict"), found[0]);
});

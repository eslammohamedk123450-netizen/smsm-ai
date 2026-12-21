// Every skill the registry verified must be reachable from the planner.
//
// Measured 21 Dec, on the modules: 195 verified, 92 named by the door, 103 in neither. The commit that
// introduced the filter said "every skill this build can run is named in the door's menu", and it was
// live for two minutes before the number was read. This test is the sentence that claim needed.
//
// Why it is worth a test rather than a comment: the filter and the menu are two lists in two files, and
// a skill added to the registry is invisible to the door until someone remembers to add it there. The
// failure is silent in the direction that matters - the tool disappears from the surface and the model
// simply never calls it, so nothing errors and no answer looks wrong.
//
// The fix is the door's, not this file's: `offeredSkillIds()` should be generated from the registry
// (families keep their hand-written order and their own ids). Deleting this test to make the build
// green would leave the next skill unreachable with nobody counting.
//
// Note for whoever wires it: this is red until that fix lands, and a red suite blocks the documented
// publish path - including a rollback, because deploy-functions.sh requires a gate record for one. So
// land the door fix and this file together, or wire it once the tree is green.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { skillCoverage } from "../../../../../scripts/skill-coverage.ts";

Deno.test("every verified skill is reachable from the planner", () => {
  const { registry, offered, inFamilies, uncovered } = skillCoverage();
  // A scan that finds nothing is a broken scan, not a clean tree.
  assert(registry.length >= 100, `only ${registry.length} verified skills found; the scan is wrong, not the code`);
  assert(offered.length > 0, "the door names no skill at all");
  assertEquals(
    uncovered,
    [],
    `${uncovered.length} verified skills are in neither the door's menu nor a family, so a turn that needs ` +
      `one has no tool for it: ${uncovered.slice(0, 20).join(", ")}${uncovered.length > 20 ? ", ..." : ""}`,
  );
  assert(inFamilies.length > 0, "no family names a skill, so the door opens nothing");
});

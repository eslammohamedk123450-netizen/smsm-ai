// The row has to carry the build the harness claims to have judged.
//
// Measured 22 Dec, v697's own rows: every one said `build_stamp_source = "bundle"` with sha 039014ca,
// so "green on 039014ca" was measured. The guard exists for the other case - a row that says "env",
// "deploy_log", "unknown" or nothing, where the same sentence would be an assumption wearing the
// harness's authority.
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { BUILD_STAMP_SOURCES, buildStampVerdict, verdictBeforeCriterion } from "./build_stamp_gate.mjs";

const SHA = "039014cafb34b317156078640d699102d8aeef84";

Deno.test("a bundle stamp with a sha is a measurement", () => {
  const verdict = buildStampVerdict({ build_stamp_source: "bundle", build_sha: SHA });
  assertEquals(verdict.measured, true);
  assertEquals(verdict.sha, SHA);
});

Deno.test("every other source is not a measurement, and says which one", () => {
  for (const source of ["env", "deploy_log", "unknown"]) {
    const verdict = buildStampVerdict({ build_stamp_source: source, build_sha: SHA });
    assertEquals(verdict.measured, false, `${source} was counted as measured`);
    assertEquals(verdict.source, source);
    assertEquals(verdict.why.includes(source), true, "the reason does not name the source that answered");
  }
  assertEquals(BUILD_STAMP_SOURCES.includes("bundle"), true);
});

Deno.test("a missing or empty stamp is not a measurement", () => {
  for (const metadata of [null, undefined, {}, { build_stamp_source: "" }, "bundle", [1, 2]]) {
    assertEquals(buildStampVerdict(metadata).measured, false, `counted ${JSON.stringify(metadata)} as measured`);
  }
});

Deno.test('a row that says "bundle" with no sha has not named a build', () => {
  for (const sha of [null, undefined, "", "   "]) {
    const verdict = buildStampVerdict({ build_stamp_source: "bundle", build_sha: sha });
    assertEquals(verdict.measured, false);
    assertEquals(verdict.sha, null);
  }
});

Deno.test("a row naming a different build than the one being judged is not a measurement", () => {
  const other = "8ed3e7684bc5ed12222dad0d843c761d2acffe5b";
  const verdict = buildStampVerdict({ build_stamp_source: "bundle", build_sha: other }, SHA);
  assertEquals(verdict.measured, false);
  assertEquals(verdict.why.includes("8ed3e768"), true, "the reason does not name the build the row carried");
  assertEquals(verdict.why.includes("039014ca"), true, "the reason does not name the build that was meant");
});

Deno.test("case and whitespace in the sha do not change the answer", () => {
  assertEquals(buildStampVerdict({ build_stamp_source: " bundle ", build_sha: ` ${SHA.toUpperCase()} ` }, SHA).measured, true);
  assertEquals(buildStampVerdict({ build_stamp_source: "bundle", build_sha: SHA }).measured, true);
});

// The harness's own precedence, tested where it lives: a run that never arrived, a shut counter, and a
// row that does not name its build are all "not measured", and only a measured build reaches the
// criterion. If this function forgets the stamp, the harness goes back to calling such a run green.
const measured = { measured: true, source: "bundle", sha: SHA, why: "ok" };
const fromEnv = buildStampVerdict({ build_stamp_source: "env", build_sha: SHA });

Deno.test("a measured build is the only case that reaches the criterion", () => {
  assertEquals(verdictBeforeCriterion({ stamp: measured }), null);
});

Deno.test("a row whose build is not from the bundle is not measured, and neither is a missing row", () => {
  assertEquals(verdictBeforeCriterion({ stamp: fromEnv }), "not_measured");
  assertEquals(verdictBeforeCriterion({ stamp: null }), "not_measured");
  assertEquals(verdictBeforeCriterion({}), "not_measured");
});

Deno.test("a turn that never arrived stays not measured, and a shut counter keeps its own label", () => {
  assertEquals(verdictBeforeCriterion({ transport: "not_measured", stamp: measured }), "not_measured");
  assertEquals(verdictBeforeCriterion({ transport: "fail", stamp: measured }), "fail");
  assertEquals(verdictBeforeCriterion({ quotaShut: true, stamp: measured }), "not_measured");
});

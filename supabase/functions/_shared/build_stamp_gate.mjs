// Does this row carry the build it claims to have run?
//
// The turn writes `build_stamp_source` beside `build_sha` (agent/build_stamp.ts): "bundle" means the sha
// is a constant inside the bytes the process is running, "env" means a deploy set it, "deploy_log" means
// only the ledger spoke, and "unknown" means nothing did. Only the first is self-knowledge.
//
// The reviewer's finding, 22 Dec: the field was written and nothing read it outside the module that
// produces it, so a harness could judge a build and report a version while the row underneath said
// `"env"` - a claim wider than the row behind it. Measured the same night on v697's own rows: every one
// carried `build_stamp_source = "bundle"` with sha 039014ca, which is what makes the harness's "green
// on 039014ca" a measured statement rather than an assumption.
//
// The rule, and it is the owner's: a row that claims a build must say the bundle carried it. Anything
// else is not a failure - nothing is broken - but it is not a measurement either, and it is counted as
// "not measured". A wrong number is worse than none.

/** Where the sha came from, in the order the turn trusts them. */
export const BUILD_STAMP_SOURCES = ["bundle", "env", "deploy_log", "unknown"];

/**
 * What a row's stamp lets the harness say.
 *
 * @param {unknown} metadata the row's `response_metadata`
 * @param {string} expectedSha the build this run means to judge, or "" to judge whatever ran
 * @returns {{measured: boolean, source: string|null, sha: string|null, why: string}}
 */
export function buildStampVerdict(metadata, expectedSha = "") {
  const meta = metadata && typeof metadata === "object" && !Array.isArray(metadata) ? metadata : null;
  const expect = String(expectedSha ?? "").trim().toLowerCase();
  if (!meta) {
    return { measured: false, source: null, sha: null, why: "the row carried no stamp at all" };
  }
  const source = typeof meta.build_stamp_source === "string" ? meta.build_stamp_source.trim() : "";
  const sha = typeof meta.build_sha === "string" && meta.build_sha.trim() !== "" ? meta.build_sha.trim().toLowerCase() : null;
  if (source === "") {
    return { measured: false, source: null, sha, why: "the row named no source for its build" };
  }
  if (source !== "bundle") {
    // "env" is the same knowledge in a weaker carrier, and it is still not this process's own bytes;
    // "deploy_log" is not knowledge about this process at all. Both are reported, neither is measured.
    return { measured: false, source, sha, why: `the build stamp came from "${source}", not the bundle` };
  }
  if (!sha) {
    return { measured: false, source, sha: null, why: 'the row said "bundle" and named no sha' };
  }
  if (expect !== "" && sha !== expect) {
    return { measured: false, source, sha, why: `the row names build ${sha.slice(0, 8)}, not ${expect.slice(0, 8)}` };
  }
  return { measured: true, source, sha, why: `build ${sha.slice(0, 8)} from the bundle` };
}

/**
 * What the harness may say before a criterion is even asked.
 *
 * The order is the owner's, and each step answers a different question: a turn that never arrived was
 * not judged (401/403/429); a shut counter is not a broken tool; a row that does not name its build
 * from the bundle is not a measurement of that build. Only when none of those is true does the
 * criterion get to judge the reply. Returning null means "ask the criterion".
 *
 * This lives here, not in the harness, because a rule the harness applies by hand is a rule with no
 * test: the plant that matters is the one where this function forgets the stamp and the harness goes
 * on calling a run green.
 */
/**
 * @param {{transport?: string|null, quotaShut?: boolean, stamp?: {measured: boolean}|null}} [input]
 * @returns {string|null}
 */
export function verdictBeforeCriterion({ transport = null, quotaShut = false, stamp = null } = {}) {
  if (transport) return transport;
  if (quotaShut) return "not_measured";
  if (!stamp || stamp.measured !== true) return "not_measured";
  return null;
}

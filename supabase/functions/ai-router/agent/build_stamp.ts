// What answered this turn, and how sure that answer is.
//
// On 22 Dec every figure of the night was tied to a build by inference: the turn metadata carried
// thirty-one keys and none named a version, and the headers carry no build fingerprint either, so
// "this ran on v691" rested on assuming the ledger had not moved during the turn.
//
// The first attempt at a fix read the newest deploy_log row and called it `build_version`. The
// reviewer refused it, correctly: the row names the newest publish, not the build in this process. A
// turn served by a warm instance one minute after a publish would have claimed the new version while
// running the old code - a wrong number is worse than none, because null says "not known" and a wrong
// number is believed.
//
// So the two are kept apart and the field says which one it is:
//   - `build_sha` is this process's own build. It comes from `_shared/build_id.ts`, a constant the
//     deploy writes into the bundle before it is made: the value is inside the bytes that shipped, so
//     reporting it is reporting the code that is running. An environment the deploy set is the second
//     source of the same knowledge; the ledger is not a source of it at all.
//   - `deploy_sha`/`deploy_version` are the newest ledger row, and they say so. They answer "what does
//     the ledger say is serving", not "what is running here".
//   - `build_stamp_source` is "bundle", "env", "deploy_log" or "unknown", and `build_sha` is null
//     unless it is "bundle" or "env". A claim may not be wider than the row behind it.
//
// Measured 22 Dec: neither credential in the vault can read or set project secrets (HTTP 403,
// edge_functions_secrets_read), so the environment path cannot be fed from this pipeline. The bundle
// path needs no permission at all, and it is the one that answers today.

import { BUILD_SHA } from "../../_shared/build_id.ts";

export type BuildStampSource = "bundle" | "env" | "deploy_log" | "unknown";

export interface BuildStamp {
  build_version: number | null;
  build_sha: string | null;
  deploy_version: number | null;
  deploy_sha: string | null;
  build_stamp_source: BuildStampSource;
}

const UNKNOWN: BuildStamp = {
  build_version: null,
  build_sha: null,
  deploy_version: null,
  deploy_sha: null,
  build_stamp_source: "unknown",
};

// One ledger read a minute per instance. A publish that lands mid-minute should not make every turn
// of that minute pay for a query. The environment is never cached: it is read every turn, because it
// is the one thing that would have to change under a running process for the stamp to be wrong.
const CACHE_MS = 60_000;

const cache = new Map<string, { at: number; stamp: BuildStamp }>();

export function forgetBuildStamp(): void {
  cache.clear();
}

function envKey(slug: string, suffix: string): string {
  return `${slug.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_${suffix}`;
}

function parseVersion(raw: string | undefined): number | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const n = Number(raw.trim());
  return Number.isFinite(n) ? n : null;
}

/**
 * The build stamp for a turn on `slug`.
 *
 * `env` and `now` are parameters so a test can plant both without touching the process.
 */
export async function readBuildStamp(
  supabase: any,
  slug = "ai-router",
  now: number = Date.now(),
  env: { get(key: string): string | undefined } = Deno.env,
  bundleSha: string = BUILD_SHA,
): Promise<BuildStamp> {
  // Self-knowledge first, and the bundle is the strongest form of it: the sha is a constant inside the
  // bytes this process is running, so nothing outside has to be asked or believed.
  const inBundle = (bundleSha ?? "").trim();
  if (inBundle !== "" && inBundle !== "unknown") {
    return {
      build_version: null,
      build_sha: inBundle,
      deploy_version: null,
      deploy_sha: null,
      build_stamp_source: "bundle",
    };
  }

  // Then an environment the deploy set before this process booted. Same knowledge, weaker carrier.
  const ownSha = (env.get(envKey(slug, "BUILD_SHA")) ?? "").trim();
  if (ownSha !== "") {
    return {
      build_version: parseVersion(env.get(envKey(slug, "BUILD_VERSION"))),
      build_sha: ownSha,
      deploy_version: null,
      deploy_sha: null,
      build_stamp_source: "env",
    };
  }

  const hit = cache.get(slug);
  if (hit && now - hit.at < CACHE_MS) return hit.stamp;

  try {
    const { data, error } = await supabase
      .from("deploy_log")
      .select("version, sha")
      .eq("slug", slug)
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();
    // A failure is not cached: the next turn asks again rather than repeating a silence for a minute.
    if (error) {
      console.error("Could not read the deployed stamp from deploy_log:", error.message ?? error);
      return UNKNOWN;
    }
    if (!data) return UNKNOWN;
    const row = data as Record<string, unknown>;
    const stamp: BuildStamp = {
      // The ledger cannot speak for this process, so it does not fill the build fields.
      build_version: null,
      build_sha: null,
      deploy_version: typeof row.version === "number" ? row.version : null,
      deploy_sha: typeof row.sha === "string" && row.sha.length > 0 ? row.sha : null,
      build_stamp_source: "deploy_log",
    };
    cache.set(slug, { at: now, stamp });
    return stamp;
  } catch (caught) {
    console.error("Could not read the deployed stamp from deploy_log:", caught);
    return UNKNOWN;
  }
}

/** The stamp as metadata keys, so a turn's record names the build without changing anything else. */
export function buildStampMetadata(stamp: BuildStamp): Record<string, number | string | null> {
  return {
    build_version: stamp.build_version,
    build_sha: stamp.build_sha,
    deploy_version: stamp.deploy_version,
    deploy_sha: stamp.deploy_sha,
    build_stamp_source: stamp.build_stamp_source,
  };
}

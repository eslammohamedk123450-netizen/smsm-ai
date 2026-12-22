// Which build answered this turn, read from the ledger at the turn.
//
// On 22 Dec every figure of the night was tied to a build by inference: the turn's metadata carried
// thirty-one keys and none of them named a version, the response headers carried none either, and the
// only way to say "this ran on v691" was to assume the ledger had not changed during the turn. An
// assumption is not a reading, so the reply now carries the reading.
//
// The source is public.deploy_log - the same rows the publish writes - because the bundle carries no
// stamp of its own and the deploy sets no environment for the function. The newest row for this slug
// is what the publisher recorded as serving.
//
// It answers null when there is no row and null when the read fails. A made-up version is worse than
// none: null says "not known", a wrong number says "this is the build" and is believed.

export interface BuildStamp {
  version: number | null;
  sha: string | null;
}

// One read a minute per instance. The ledger changes when a publish lands, and a publish that landed
// mid-turn should not make every turn of that minute pay for a query.
const CACHE_MS = 60_000;

const cache = new Map<string, { at: number; stamp: BuildStamp }>();

export function forgetBuildStamp(): void {
  cache.clear();
}

/**
 * The newest deploy_log row for `slug`, as this instance last read it.
 *
 * `now` is a parameter so a test can move the clock instead of sleeping.
 */
export async function readBuildStamp(
  supabase: any,
  slug = "ai-router",
  now: number = Date.now(),
): Promise<BuildStamp> {
  const hit = cache.get(slug);
  if (hit && now - hit.at < CACHE_MS) return hit.stamp;

  const unknown: BuildStamp = { version: null, sha: null };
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
      console.error("Could not read the build stamp from deploy_log:", error.message ?? error);
      return unknown;
    }
    const row = (data ?? {}) as Record<string, unknown>;
    const stamp: BuildStamp = {
      version: typeof row.version === "number" ? row.version : null,
      sha: typeof row.sha === "string" && row.sha.length > 0 ? row.sha : null,
    };
    cache.set(slug, { at: now, stamp });
    return stamp;
  } catch (caught) {
    console.error("Could not read the build stamp from deploy_log:", caught);
    return unknown;
  }
}

/** The stamp as metadata keys, so a turn's record names the build without changing anything else. */
export function buildStampMetadata(stamp: BuildStamp): Record<string, number | string | null> {
  return { build_version: stamp.version, build_sha: stamp.sha };
}

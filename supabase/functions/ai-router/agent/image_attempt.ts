// What one direct image attempt produced, and the one sentence a person gets when it failed.
//
// The image model is on whenever this runs: the turn only reaches here after the catalog says an
// image model is active. A failed attempt used to answer with the sentence for a feature that is
// switched off (pre_route.ts, imageUnavailableReply), which told the person the opposite of the
// truth in exactly the case where the model had just been tried and failed. The sentence below is
// true whether the provider threw or answered ok with no file: the picture did not come out this
// time, the feature is on, ask again.

export type ImageAttempt =
  | { ok: true; url: string }
  | { ok: false; reason: string; providerBody?: string };

/** The one sentence for a picture that was attempted and did not come out. */
export function imageAttemptFailedReply(arabic = true): string {
  if (!arabic) {
    return "I tried to make the picture and it did not come out this time. Image generation is on, so ask me for it again in a moment.";
  }
  return "حاولت أعمل الصورة، بس ما طلعتش المرة دي. توليد الصور شغال، فجرّب تطلبها تاني بعد شوية.";
}

function providerBodyOf(value: unknown): string {
  try {
    const text = JSON.stringify(value);
    return typeof text === "string" ? text.slice(0, 2000) : String(value).slice(0, 2000);
  } catch {
    return String(value).slice(0, 2000);
  }
}

/**
 * What the skill's own answer means. A picture is a picture only when the answer says ok and carries
 * a real http(s) file; anything else is a failed attempt, with the skill's own refusal word when it
 * gave one.
 */
export function imageAttemptOutcome(result: unknown): ImageAttempt {
  const answer = (result ?? {}) as { ok?: unknown; files?: unknown; refused?: unknown };
  const files = Array.isArray(answer.files) ? answer.files : [];
  const file = files.find((item) => {
    const url = item && typeof item === "object" ? (item as { url?: unknown }).url : null;
    return typeof url === "string" && /^https?:\/\//iu.test(url);
  });
  if (answer.ok === true && file) return { ok: true, url: String((file as { url: string }).url) };
  return { ok: false, reason: String(answer.refused ?? "no_file"), providerBody: providerBodyOf(result) };
}

/**
 * The attempt itself. A skill that throws and a skill that answers with no file are the same failure
 * to the person, so both come back in one shape and one sentence; only the reason differs, and that
 * reason stays in the log.
 */
export async function runImageAttempt(run: () => Promise<unknown>): Promise<ImageAttempt> {
  try {
    return imageAttemptOutcome(await run());
  } catch (error) {
    return { ok: false, reason: "threw", providerBody: String(error).slice(0, 2000) };
  }
}

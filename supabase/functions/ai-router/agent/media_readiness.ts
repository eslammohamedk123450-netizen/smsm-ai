// Whether a media service is on, off, or could not be told apart.
//
// The catalog query answers "no active model" in two very different situations: the catalog really
// holds no active row, and the query itself failed. Reading both as "off" is how a database error
// told a person that image generation was switched off while an image model was active. A failure
// to check is its own state, and it gets its own sentence.

export type MediaReadiness = "ready" | "off" | "unknown";

/**
 * The readiness a lookup reports: true when the catalog holds an active row, false when it holds
 * none, null when the lookup could not tell. A throw is also "could not tell", never "off".
 */
export async function mediaReadiness(lookup: () => Promise<boolean | null>): Promise<MediaReadiness> {
  try {
    const active = await lookup();
    if (active === null) return "unknown";
    return active ? "ready" : "off";
  } catch {
    return "unknown";
  }
}

/**
 * The words for an image request whose state could not be checked. It says the check failed and
 * asks again shortly; it never claims the feature is switched off, because it does not know.
 */
export function imageStateUnknownReply(arabic = true): string {
  if (!arabic) {
    return "I could not check whether image generation is working right now, so I did not make the picture. Ask me again in a moment.";
  }
  return "مش قادر أشوف توليد الصور شغال ولا لأ دلوقتي، فما عملتش الصورة. جرّب تطلبها تاني بعد شوية.";
}

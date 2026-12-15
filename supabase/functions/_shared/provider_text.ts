// supabase/functions/_shared/provider_text.ts
//
// A provider's error string is not something to say to a person.
//
// The live case, 16 Dec 01:23 EET: a 503 closed a turn and the reply he read was the provider's own
// message, in its own words, describing its own infrastructure. He said it twice: he does not want
// infrastructure language reaching him. So an answer that IS a provider error is caught here and
// replaced with the honest sentence; an answer that merely mentions one is left alone, because he
// asks about errors for a living and a guard that mangles a real answer costs more than the bug.
//
// Narrow on purpose: a marker that only a provider's error body carries, and the answer has to be
// mostly that body - short, or opening with it. An error quoted inside an explanation is not a
// provider talking to him; it is him being told something true.

/** Markers that only a provider's own error body carries. */
const PROVIDER_MARKERS: ReadonlyArray<{ pattern: RegExp; name: string }> = [
  { pattern: /provider_http_\d{3}/i, name: "provider_http_status" },
  { pattern: /\binsufficient[ _]quota\b/i, name: "insufficient_quota" },
  { pattern: /\brate[ _-]?limit(?:ed|_exceeded| exceeded)\b/i, name: "rate_limit" },
  { pattern: /\bcontext[ _]length[ _]exceeded\b/i, name: "context_length" },
  { pattern: /\bmodel_not_found\b|\bno such model\b/i, name: "model_not_found" },
  { pattern: /\bupstream (?:error|connect|timeout|unavailable)\b/i, name: "upstream" },
  { pattern: /\b(?:service|server) (?:unavailable|overloaded)\b|\boverloaded\b|\bhigh load\b/i, name: "overloaded" },
  { pattern: /^\s*\{\s*"error"\s*:/i, name: "error_object" },
];

/** An answer this short that carries a marker is the error, not a discussion of one. */
const SHORT_ANSWER_CHARS = 400;

export interface ProviderTextHit {
  /** Which marker matched, so the next one is measurable instead of anecdotal. */
  marker: string;
}

/**
 * The marker that makes this answer a provider's error, or null when the answer is a person's.
 *
 * Two ways in: a marker that opens the answer (the provider body pasted straight through), or a
 * marker inside an answer too short to be anything but that body.
 */
export function findProviderText(answer: string): ProviderTextHit | null {
  const text = String(answer ?? "");
  if (!text.trim()) return null;
  for (const { pattern, name } of PROVIDER_MARKERS) {
    const match = pattern.exec(text);
    if (!match) continue;
    const atStart = match.index <= 40;
    if (atStart || text.length <= SHORT_ANSWER_CHARS) return { marker: name };
  }
  return null;
}

/**
 * What he reads instead.
 *
 * It says it could not answer, in her voice, and it names no plumbing: no provider, no status, no
 * suggestion he cannot act on. A failure sentence that explains the machinery teaches him to stop
 * asking, which costs more than the answer he did not get.
 */
export const PROVIDER_TEXT_REPLACED = "معلش، مقدرتش أرد على ده دلوقتي.";

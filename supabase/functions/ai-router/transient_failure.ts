// supabase/functions/ai-router/transient_failure.ts
//
// A provider that is busy right now, told apart from a request that is wrong.
//
// The live turn that named this, 16 Dec 01:23 EET: the first model in the chat order answered 503
// after 6,599ms, the free
// chain's 5s window had already closed, the next candidate was never tried, and the turn ended by
// repeating the provider's own sentence back to him. A 503 means busy now, not impossible, and a
// chain that gives up because the first horse was slow to say "busy" is a chain with one horse.
//
// So a transient status earns exactly one more ask, and a 4xx that means the request itself is wrong
// earns none: repeating it would only spend the same allowance twice.

/** How long to wait before the one retry, long enough for a busy stack to shed a burst. */
export const TRANSIENT_RETRY_WAIT_MS = 800;

/** The statuses that mean "busy now": overload, rate limiting, and a gateway with nothing behind it. */
const TRANSIENT_STATUSES = new Set([429, 502, 503, 504]);

/**
 * A dropped connection or a refused socket is the same kind of thing as a 503: fast, and nothing to
 * do with the request.
 *
 * A response timeout is deliberately NOT here. It already spent the candidate's whole allowance, so
 * asking the same horse again would push the next candidate further back - which is the extra pass
 * past the deadline by another name. A slow failure moves the chain on; a fast one gets one more ask.
 */
const TRANSIENT_NETWORK = /fetch failed|connection (?:reset|refused|closed)|ECONNRESET|ECONNREFUSED|network error|socket hang up/i;

/**
 * True when this failure is worth one more ask.
 *
 * A 4xx is never included, and neither is an empty answer, which already has its own one retry in
 * provider_retry.ts, and neither is a response timeout, which has already had its turn.
 */
export function isTransientProviderFailure(errorText: string): boolean {
  const text = String(errorText ?? "");
  const statusMatch = text.match(/provider_http_(\d{3})/i);
  if (statusMatch) return TRANSIENT_STATUSES.has(Number(statusMatch[1]));
  if (/provider returned no text/i.test(text)) return false;
  return TRANSIENT_NETWORK.test(text);
}

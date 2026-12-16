// supabase/functions/ai-router/transient_failure.ts
//
// A provider that is busy right now, told apart from a request that is wrong.
//
// The live turn that named this, 16 Dec 01:23 EET: the first model in the chat order answered 503
// after 6,599ms and the turn ended by repeating the provider's own sentence back to him.
//
// The first version of this file decided by matching the error message: it parsed
// /provider_http_(\d{3})/ back out of a string that had just been built from a number, and carried a
// word list ("fetch failed", "ECONNRESET", "socket hang up") for the network case. That is a decision
// made of language, and language can be beaten by a provider that words its failure differently. The
// number exists at the throw site, so it is carried as a number and the decision is made from it.
//
// The owner's rule, 16 Dec: a decision based on matching words is fragile; a decision based on a fact
// that exists is what we build. This file is the fact.

/** How long to wait before the one retry, long enough for a busy stack to shed a burst. */
export const TRANSIENT_RETRY_WAIT_MS = 800;

/** The statuses that mean "busy now": overload, rate limiting, and a gateway with nothing behind it. */
const TRANSIENT_STATUSES = new Set([429, 502, 503, 504]);

/**
 * True when this HTTP status is worth one more ask.
 *
 * A 4xx that means the request itself is wrong earns none: repeating it spends the same allowance on
 * the same refusal. A response timeout is not here either - it already spent the candidate's whole
 * turn, so the next candidate is the better ask.
 */
export function isTransientStatus(status: number | null | undefined): boolean {
  return typeof status === "number" && TRANSIENT_STATUSES.has(status);
}

/** A dropped socket or a refused connection: no status exists, and the transport said so. */
export function isTransientNetworkFailure(input: { networkFailure: boolean }): boolean {
  return input.networkFailure === true;
}

/** What a provider call failed with, as facts rather than as a sentence about the failure. */
export interface ProviderFailureFacts {
  status?: number;
  networkFailure?: boolean;
}

/** One predicate over the facts, so the retry has a single reason to exist. */
export function deservesOneMoreAsk(facts: ProviderFailureFacts): boolean {
  return isTransientStatus(facts.status) || isTransientNetworkFailure({ networkFailure: facts.networkFailure === true });
}

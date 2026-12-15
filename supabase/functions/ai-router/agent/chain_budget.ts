// supabase/functions/ai-router/agent/chain_budget.ts
//
// How long a chat turn may spend looking for a model before it has to settle.
//
// The live turn that named this: 100.5 seconds, of which 60.5 were three separate waits that each
// ran the full free-race allowance and returned nothing. The chain was sequential, so three dead
// candidates cost three allowances in a row: 3 x 20s before anything else in the turn could happen.
// The person paid all of it and got no answer out of any of them.
//
// The allowance is the right size for one candidate and the wrong size for a chain. So the chain
// gets a deadline of its own: one allowance for the first horse, plus a short tail that is enough
// for the next candidate to say its first word. A horse that answers inside its allowance is
// untouched, which is the whole point: the first horse's own p95 is 15.7s and the tail must never
// eat into that. What changes is the worst case, not the normal one.

/**
 * The tail a chain keeps for the horse after the first.
 *
 * A fast candidate in this lane produced its first chunk in about 800ms, so 3s is the same number
 * with room for one slow round trip. It is not a second allowance: it is only enough to hear the
 * next horse start talking, because that is all a failover needs to succeed.
 */
export const CHAIN_TAIL_MS = 3000;

/** The deadline for one chain of candidates, measured from the moment the first horse started. */
export function chainDeadline(startedAtMs: number, perCandidateMs: number): number {
  const perCandidate = Math.max(0, Math.floor(perCandidateMs));
  return Math.floor(startedAtMs) + perCandidate + CHAIN_TAIL_MS;
}

/**
 * What this candidate may spend, or null when the chain is over.
 *
 * The candidate never gets more than its own allowance and never more than the chain has left. A
 * healthy first horse sees its own allowance unchanged; a horse after a dead one sees the tail; a
 * horse after that sees nothing, and the chain ends instead of queueing another full allowance.
 */
export function nextCandidateBudget(input: { now: number; deadline: number; ownBudget: number }): number | null {
  const own = Math.max(0, Math.floor(input.ownBudget));
  const left = Math.floor(input.deadline) - Math.floor(input.now);
  if (left <= 0 || own <= 0) return null;
  return Math.min(own, left);
}

/**
 * What one more ask may spend after a provider said "busy".
 *
 * A 503 at 01:23 EET ended a turn with the provider's own sentence. A busy provider is not an
 * impossible request, so it earns exactly one more ask - but never at the next horse's expense: the
 * retry may only spend what is left of the chain after the tail the candidate that follows will
 * need. Below a second of room there is no retry to make, because a truncated ask is the same
 * failure with a longer wait.
 */
export function retryAfterTransient(input: { now: number; deadline: number; ownBudget: number; waitMs: number }): number | null {
  const afterWait = Math.floor(input.now) + Math.max(0, Math.floor(input.waitMs));
  const own = Math.max(0, Math.floor(input.ownBudget));
  const left = Math.floor(input.deadline) - CHAIN_TAIL_MS - afterWait;
  if (left <= 0 || own <= 0) return null;
  const budget = Math.min(own, left);
  return budget >= 1000 ? budget : null;
}

/**
 * When the second horse starts, counted from the start of the TURN.
 *
 * He complained about 20 to 30 seconds, and the shape of the fix is to stop waiting for one horse to
 * finish before asking another: luna starts as it always did, and if it has not answered three
 * seconds in, gemini starts alongside it with its own allowance, first to answer wins and the other
 * is aborted. A luna answer at 2.9 seconds starts nothing extra, which is what keeps the common case
 * free. Measured on 4 hours of attempts: p50 1.7s, p95 7.4s, and 25.6% of turns crossed 3s - so this
 * changes a quarter of turns, not a rare tail.
 *
 * The delay is measured from the turn's start, not from when the first candidate began, so the
 * pre-model work (2.7-4.5s measured tonight) cannot eat the hedge window.
 */
export const HEDGE_AFTER_MS = 3000;

/** What the companion's stagger should be, given how long the turn has already spent. */
export function hedgeStartDelayMs(input: { turnStartedAt: number; now: number; hedgeAfterMs?: number }): number {
  const after = Math.max(0, Math.floor(input.hedgeAfterMs ?? HEDGE_AFTER_MS));
  const elapsed = Math.max(0, Math.floor(input.now) - Math.floor(input.turnStartedAt));
  return Math.max(0, after - elapsed);
}

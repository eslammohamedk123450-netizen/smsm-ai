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

/**
 * How many horses after the first may be heard from.
 *
 * One tail was the right number for the turn that named it (three full allowances in a row) and the
 * wrong number for this one: on 16 Dec a turn died at 26-28s with the first horse timing out at
 * 20003ms and exactly one horse behind it getting the same 3s. Everything past the second candidate
 * was unreachable whatever it was, which is how a turn ends with no reply at all while eight models
 * sit in the chain. Three tails is 9s of listening, not three allowances: a healthy candidate's
 * first chunk measured about 800ms.
 */
export const MAX_TAIL_HORSES = 3;

/**
 * The ceiling on a chain, so a longer tail cannot become a longer wait.
 *
 * The live allowance is 20s, so three tails land at 29s and the ceiling is 30s. The ceiling bounds
 * the tails, never the first horse: a caller whose own allowance is larger keeps that allowance.
 */
export const CHAIN_CEILING_MS = 30_000;

/** The deadline for one chain of candidates, measured from the moment the first horse started. */
export function chainDeadline(startedAtMs: number, perCandidateMs: number, horsesAfter = 1): number {
  const perCandidate = Math.max(0, Math.floor(perCandidateMs));
  const tails = Math.max(0, Math.floor(horsesAfter));
  // The ceiling bounds the tails, never the first horse: a caller whose own allowance is larger
  // keeps that allowance. It also floors at one tail, because a first allowance that reached the
  // ceiling used to leave every horse behind it at zero - the first horse's own budget is read from
  // a settings row and can be raised without this arithmetic knowing, and a chain with no tail is
  // a turn that dies on the first dead horse.
  const ceiling = Math.max(perCandidate + CHAIN_TAIL_MS, CHAIN_CEILING_MS);
  return Math.floor(startedAtMs) + Math.min(perCandidate + CHAIN_TAIL_MS * tails, ceiling);
}

/**
 * What this candidate may spend, or null when the chain is over.
 *
 * The candidate never gets more than its own allowance and never more than the chain has left. A
 * healthy first horse sees its own allowance unchanged; a horse after a dead one sees the tail; a
 * horse after that sees nothing, and the chain ends instead of queueing another full allowance.
 */
export function nextCandidateBudget(input: { now: number; deadline: number; ownBudget: number; capMs?: number }): number | null {
  const own = Math.max(0, Math.floor(input.ownBudget));
  const left = Math.floor(input.deadline) - Math.floor(input.now);
  if (left <= 0 || own <= 0) return null;
  // A horse after the first is heard from, not given a second allowance: the cap is what turns the
  // chain's remaining time into one tail per horse instead of nine seconds for whichever horse is
  // next in line. Without it a longer deadline only makes the second wait longer.
  const cap = input.capMs === undefined ? Infinity : Math.max(0, Math.floor(input.capMs));
  return Math.min(own, left, cap);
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

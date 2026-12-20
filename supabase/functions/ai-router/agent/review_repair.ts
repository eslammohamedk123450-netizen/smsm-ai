// Whether the turn has room for the one repair step a reviewer's refusal is allowed to buy.
//
// Measured 20 Dec: three of twenty turns ended `review_retry_unrepairable` - the reviewer asked for a
// tool call or for a sentence to be removed, the path could do neither in place, and the person got a
// failure line over work that was one step away. The repair is one step, inside the turn's own clock,
// and it is spent once: this is the arithmetic that says whether it can be spent at all.
//
// Both numbers are hard, not advisory. A step started with less time than it needs is a deadline, and
// a deadline is a worse answer than the withhold it replaced. The corrections cap is the same one the
// loop already applies to what the planner reads: a fourth correction is a note nobody wrote for.

/** Below this the step cannot finish and record itself inside the turn. */
export const REVIEW_REPAIR_MIN_MS = 8000;
/** The planner reads at most three corrections; a repair note is the third. */
export const REVIEW_REPAIR_MAX_CORRECTIONS = 3;

export function reviewRepairIsWorthATry(input: { remainingMs: number; correctionsUsed: number }): boolean {
  if (!Number.isFinite(input.remainingMs) || input.remainingMs < REVIEW_REPAIR_MIN_MS) return false;
  if (!Number.isFinite(input.correctionsUsed) || input.correctionsUsed < 0) return false;
  return input.correctionsUsed < REVIEW_REPAIR_MAX_CORRECTIONS;
}

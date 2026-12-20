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

/**
 * Whether the answer the repair step produced may be served.
 *
 * A new answer is new content, and the guards judge content: the draft that came out of the first
 * planner pass was checked by `figure_guard`, by the evidence-denial check and by the leak check
 * before it could be served, so a second pass that skipped them would serve an invented figure the
 * first draft would have been stopped for. Measured 20 Dec by the reviewer on v623: the repair
 * replaced `content` after `figure_guard` had already run, and nothing re-read the new text.
 *
 * The leak check is not here because it runs again at serve time on whatever `content` holds by then;
 * these two do not, so they are asked here by the caller and answered as booleans.
 */
export function repairedAnswerMayBeServed(input: {
  answer: string;
  deniesHeldEvidence: boolean;
  figureRefused: boolean;
}): boolean {
  if (!String(input.answer ?? "").trim()) return false;
  if (input.deniesHeldEvidence) return false;
  if (input.figureRefused) return false;
  return true;
}

/**
 * Whether a rejection buys the one repair step.
 *
 * Two kinds of rejection reach the same branch and need opposite handling. One quotes the sentence it
 * refused: the problem is in that sentence, so it is removed or the reply is withheld, and rewriting is
 * the wrong tool. The other quotes nothing and asks for something concrete - "Provide a complete email
 * draft ... without requesting additional info" - and that is the same situation the retry branch
 * repairs. Measured 20 Dec: every refusal the day produced arrived as `rejected`, so a repair wired to
 * `retry` alone covered none of them.
 *
 * A reply the claim guard already emptied is not repairable here: there is nothing left to repair, and
 * the withhold says the true thing.
 */
export function rejectionBuysARepair(input: {
  feedback: string;
  quotesTheDraft: boolean;
  claimsEmptiedTheReply: boolean;
}): boolean {
  if (input.claimsEmptiedTheReply) return false;
  if (!String(input.feedback ?? "").trim()) return false;
  return !input.quotesTheDraft;
}

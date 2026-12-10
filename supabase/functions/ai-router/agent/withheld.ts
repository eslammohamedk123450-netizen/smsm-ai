// supabase/functions/ai-router/agent/withheld.ts
//
// An answer the loop decided not to send, and the two decisions that kept going wrong about it.
//
// Two stages can withhold a draft: the reviewer, when the draft fails its check, and the figure guard,
// when the number the draft states appears in none of the rows the search returned. Both used to end
// the turn without saying why, so the envelope carried no reason code and a client rendering failure
// had nothing to choose a sentence with.
//
// The second decision is the one the live dollar turn got wrong. The reviewer rejected a draft that
// said "1 USD = 1 EGP" against evidence that said 54.05, and named the error in its feedback; the loop
// treated that rejection as final, so the bounded revision it already owns was never spent and the
// turn ended as a failure with the reviewer's fix sitting unread.

/**
 * What the person reads when the loop withholds its own draft.
 *
 * One sentence for both stages, because the story is the same one: the loop had an answer and did not
 * trust it enough to send it. It is not the service-pressure sentence. On the live dollar turn the
 * reviewer worked, the model answered twice and nothing was under pressure, so telling the person to
 * try again in a moment named the wrong cause and invited a retry that would fail the same way.
 *
 * The sentence names no stage, no model, no count and no code; it promises no time and no fix; and it
 * blames neither the person nor their connection.
 */
export const WITHHELD_TEXT = "مش هبعتلك إجابة مش متأكد منها. جرّب تسأل بطريقة تانية.";

/**
 * The reason code each stage reports, and the sentence comes from that code rather than from here.
 *
 * Two codes rather than one because the log's cause has to be true: a reviewer rejection and an
 * unsupported figure are different events, and `suly_turn_failures` is read to answer "what happened".
 * The person's story is decided in `_shared/turn_failure.ts`, where the wording lane maps a code to
 * its words, so both codes can speak the same sentence without the record losing which one happened.
 */
export const WITHHELD_CODES = {
  reviewer: "review_rejected",
  figure_guard: "figure_unsupported",
  evidence_denial: "answer_denied_held_evidence",
} as const;

export type WithheldBy = "reviewer" | "figure_guard" | "evidence_denial" | null;

/** The reason code for the stage that withheld the answer. */
export function withheldCode(by: Exclude<WithheldBy, null>): string {
  return WITHHELD_CODES[by];
}

export type ReviewRevisionInput = {
  verdict: "approved" | "retry" | "rejected";
  /** True when this turn has not spent its one revision yet. */
  revisionUnspent: boolean;
  /** The reviewer's own sentence, which the rewrite carries verbatim. */
  feedback: string;
};

/**
 * Whether the loop should spend its bounded revision instead of ending the turn.
 *
 * "retry" is a request to revise. A "rejected" verdict that came with a sentence is the same request
 * about a worse draft, and it is the case that most needs the rewrite: the reviewer named the defect
 * and the evidence already holds the fix. A rejection with nothing named, or with the revision already
 * spent, stays final, so a reviewer cannot spend the turn any more than it could before.
 */
export function shouldReviseAfterReview(input: ReviewRevisionInput): boolean {
  if (input.verdict === "approved") return false;
  if (input.verdict === "retry") return true;
  return input.revisionUnspent && input.feedback.trim().length > 0;
}

export type TurnStatusInput = {
  withheldBy: WithheldBy;
  /** The loop's own status, e.g. completed or needs_confirmation. */
  loopStatus: string;
  cancelled: boolean;
  /** The failure reason the loop itself recorded, if any. */
  failureReason: string | null;
};

/**
 * The status fields the turn reports, so the client is not told two things at once.
 *
 * Before this, a rejected answer was written to the workspace and the task ledger as failed while the
 * response envelope said the turn completed, and the envelope carried no reason code at all. Whichever
 * of the two the client read, the other was false.
 */
export function turnStatusFields(
  input: TurnStatusInput,
): { agent_status: string; agent_failure_reason: string | null; withheld_by: WithheldBy } {
  if (input.cancelled) {
    return { agent_status: "cancelled", agent_failure_reason: input.failureReason, withheld_by: input.withheldBy };
  }
  if (input.withheldBy) {
    return { agent_status: "failed", agent_failure_reason: withheldCode(input.withheldBy), withheld_by: input.withheldBy };
  }
  return { agent_status: input.loopStatus, agent_failure_reason: input.failureReason, withheld_by: null };
}

export type ReviewRecordInput = {
  /** Whether a reviewer model actually produced the verdict this turn acted on. */
  reviewerAnswered: boolean;
  /** How many reviewer candidates the turn could have called at all. Zero is its own defect. */
  candidatesAvailable?: number;
  /** How many candidates answered in prose instead of the required verdict. */
  invalidVerdicts?: number;
};

/**
 * What the review stage may write down, and whether the person is told it went unreviewed.
 *
 * The row used to be written on every path inside the review block, and `reviewVerdict` starts at
 * "approved", so a turn where no reviewer answered still left an approved row behind while the answer
 * told the person it had not been reviewed. The database and the sentence disagreed, and the database
 * was the one that was wrong: no model approved anything.
 */
export type ReviewRecordResult = {
  recordReview: boolean;
  taskStatus: "completed" | "failed";
  unreviewed: boolean;
  /**
   * Why no verdict exists, for the cause row. Null when one does.
   *
   * "No reviewer answered" has two causes that need different fixes: a pool with nothing in it,
   * which is a lane defect, and a pool that answered nothing usable, which is a provider defect.
   * Leaving both as a silent null is what let a whole lane run unreviewed for three turns with no
   * row anywhere saying so.
   */
  reason: "reviewer_unavailable" | "reviewer_no_verdict" | "reviewer_invalid_verdict" | null;
};

export function reviewRecord(input: ReviewRecordInput): ReviewRecordResult {
  if (input.reviewerAnswered) return { recordReview: true, taskStatus: "completed", unreviewed: false, reason: null };
  const available = Math.max(0, Math.floor(input.candidatesAvailable ?? 1));
  const invalid = Math.max(0, Math.floor(input.invalidVerdicts ?? 0));
  return {
    recordReview: false,
    taskStatus: "failed",
    unreviewed: true,
    // Three causes that need three different fixes, and tonight showed how easily one reads as
    // another: no reviewer in the pool at all, a pool that was asked and answered nothing usable, and
    // candidates that answered in prose instead of the required verdict. The last one is a model
    // replying to the request rather than judging the draft, and it must not hide inside "no verdict".
    reason: available === 0
      ? "reviewer_unavailable"
      : invalid > 0 ? "reviewer_invalid_verdict" : "reviewer_no_verdict",
  };
}

/**
 * Does this answer deny the data the turn already holds?
 *
 * The turn that named this: vault.list returned thirty-five secrets, the planner's next call died on
 * a closed stream, the fallback answered blind, and the person read that it could not see the vault.
 * The reviewer approved it. A sentence that says it cannot reach something the same turn just fetched
 * is not a draft to be improved; it is a contradiction, and no gate may serve it.
 */
export function deniesHeldEvidence(content: string, completedToolResults: number): boolean {
  if (completedToolResults <= 0) return false;
  const text = String(content ?? "").replace(/\u200f|\u200e/g, "");
  return [
    /(ما|مش|لا)\s*(عنديش|عندي|قادر|قادرة|أقدر|اقدر|أستطيع|استطيع)\s*(وصول|أشوف|اشوف|أوصل|اوصل)/u,
    /(ما|مش|لا)\s*(فيش|فيه|يوجد)?\s*(وصول|access)/u,
    /can\s*not|cannot|can't|don't have|do not have|no access/i,
  ].some((pattern) => pattern.test(text)) && /(وصول|أشوف|اشوف|access|see|reach)/iu.test(text);
}

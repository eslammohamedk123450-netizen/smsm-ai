// supabase/functions/ai-router/agent/review_verdict.ts
//
// The reviewer's verdict, and what happens when there is not one.
//
// A reviewer that answers prose, or JSON of the wrong shape, leaves the draft unreviewed. The draft
// still ships - a person waiting for an answer should not be left with nothing because a second
// model broke format - but the answer says it was not independently checked. Before this, the turn
// recorded an attempt failure and the answer claimed nothing at all.

export type ReviewerVerdict = { verdict: "approved" | "retry" | "rejected"; feedback: string };

/** Read the reviewer's reply, or null when it is not the required verdict object. */
export function parseReviewerVerdict(raw: string): ReviewerVerdict | null {
  const text = raw.trim().replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/, "");
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const verdict = record.verdict;
  if (verdict !== "approved" && verdict !== "retry" && verdict !== "rejected") return null;
  return { verdict, feedback: typeof record.feedback === "string" ? record.feedback : "" };
}

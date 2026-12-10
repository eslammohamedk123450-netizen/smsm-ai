// Whether the planner's draft still needs the summarizer rewrite.
//
// The agent turn used to always run a second model call (the summarizer) over
// the planner's finished draft. Measured on the same question with the same
// model and evidence, the rewrite returned the draft byte-for-byte on one ask
// and, on another, dropped a date the answer was required to name. The reviewer
// below stays the quality gate, and its bounded revision still uses the
// summarizer pool, so the rewrite only earns its call when the draft is not
// already a finished prose answer.
export const DRAFT_SUMMARIZER_MAX_CHARS = 4000;
export const DRAFT_SUMMARIZER_MIN_CHARS = 20;

export function draftNeedsSummarizer(content: string): boolean {
  const text = (content ?? "").trim();
  if (text.length < DRAFT_SUMMARIZER_MIN_CHARS) return true;
  if (text.length > DRAFT_SUMMARIZER_MAX_CHARS) return true;
  // A JSON object, a fenced block, or a raw tool payload is not an answer yet.
  if (/^[[{]/.test(text)) return true;
  if (/```/.test(text)) return true;
  if (/^\s*"[a-z_]+"\s*:/i.test(text)) return true;
  return false;
}

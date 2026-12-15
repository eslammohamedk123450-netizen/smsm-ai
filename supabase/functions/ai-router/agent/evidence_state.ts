// supabase/functions/ai-router/agent/evidence_state.ts
//
// What the evidence reader knows about its own gaps.
//
// Two states were silent before this module: a tool result that is not JSON (the reader parsed it,
// got nothing, and the answer was written as if the tool never ran), and evidence over the character
// budget (cut, and the answer presented the remainder as the whole picture). Both are now recorded
// and both are said out loud in one plain sentence, because an answer that hides its own gaps is
// worse than a shorter answer.

export type EvidenceEntry = { tool: string; result: string };

/** The total characters of tool results the loop will carry into the answer. */
export const EVIDENCE_CHAR_LIMIT = 24000;

/**
 * What one read is allowed to hand the model.
 *
 * The total budget was the only bound, so a single tool result could take all of it: on 13 Dec a
 * gmail.unread returned 178,904 characters - every unread message in full - for a question about five
 * of them, and the turn was answered from a cut record. A connector or skill read gets its own smaller
 * room, so a flood crowds out nothing but itself.
 */
export const SINGLE_READ_CHAR_LIMIT = 8000;

/** The answer was never independently reviewed. */
export const REVIEW_UNAVAILABLE_NOTE = "الإجابة دي ما اتراجعتش مراجعة مستقلة قبل ما تتبعت، فاعتبرها مسودة محتاجة تأكيد.";

/** A tool ran and its result could not be read. */
// These two sentences are ours, and they are read by the same exit filter that keeps our machinery out
// of his mouth: the unreadable note used to say «خطوة أداة», which that filter turns into the apology
// sentence, so an honest note about a cut result replaced the whole answer. They are worded without a
// single machinery word now, and a test holds them to it.
export const EVIDENCE_UNREADABLE_NOTE = "خطوة القراءة اشتغلت فعلًا، بس نتيجتها ما وصلتش ليّ، فالإجابة دي مش مبنية عليها.";

/** Evidence was cut to fit. */
export const EVIDENCE_TRUNCATED_NOTE = "النتيجة كانت أطول من المساحة المتاحة، فقريت جزء منها بس، وممكن يكون فيه تفاصيل ناقصة.";

/**
 * Fit one tool result into the budget.
 *
 * A cut result is stored as a parseable envelope, not as a sliced JSON string: a sliced string is
 * invalid JSON, the reader then reports nothing at all, and the answer is written as if the tool
 * never ran. `entry: null` means there was no room left for this result at all.
 */
export function boundEvidenceResult(
  tool: string,
  serialized: string,
  usedChars: number,
  limit: number = EVIDENCE_CHAR_LIMIT,
): { entry: EvidenceEntry | null; truncated: boolean } {
  const remaining = Math.max(0, limit - usedChars);
  if (remaining === 0) return { entry: null, truncated: true };
  if (serialized.length <= remaining) return { entry: { tool, result: serialized }, truncated: false };
  const room = Math.max(0, remaining - 240);
  const envelope = JSON.stringify({
    truncated: true,
    tool,
    original_characters: serialized.length,
    note: "The rest of this tool result was cut to fit the evidence budget.",
    excerpt: serialized.slice(0, room),
  });
  return { entry: { tool, result: envelope }, truncated: true };
}

/** Which carried entries the answer cannot rely on: unreadable ones and cut ones. */
/** The reviewer's share of the evidence. It was cut at 16 000 characters with nothing saying so,
 *  which lets a reviewer approve an answer while looking at part of the record and never know: the
 *  same class of defect as a judge that cannot see what it is judging. The note goes after the cut
 *  text, where it cannot be mistaken for part of the record. */
export const REVIEWER_EVIDENCE_LIMIT = 16000;

export const REVIEWER_EVIDENCE_CUT_NOTE =
  "\n\n[The tool evidence above was cut to fit the reviewer budget. What you can see is part of the record, not all of it: judge only what is here, and when the missing part could carry a figure or a fact you would otherwise check, say so in your feedback instead of approving as if the evidence were whole.]";

export function boundedReviewerEvidence(entries: EvidenceEntry[]): { text: string; truncated: boolean } {
  const serialized = JSON.stringify(entries);
  if (serialized.length <= REVIEWER_EVIDENCE_LIMIT) return { text: serialized, truncated: false };
  const room = Math.max(0, REVIEWER_EVIDENCE_LIMIT - REVIEWER_EVIDENCE_CUT_NOTE.length);
  return { text: serialized.slice(0, room) + REVIEWER_EVIDENCE_CUT_NOTE, truncated: true };
}

export function evidenceIssues(entries: EvidenceEntry[]): { unreadable: string[]; truncated: string[] } {
  const unreadable: string[] = [];
  const truncated: string[] = [];
  for (const entry of entries) {
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(entry.result);
    } catch {
      unreadable.push(entry.tool);
      continue;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      unreadable.push(entry.tool);
      continue;
    }
    if ((parsed as Record<string, unknown>).truncated === true) truncated.push(entry.tool);
  }
  return { unreadable, truncated };
}

/** The sentences the answer carries for the gaps above. Empty when there is nothing to say. */
export function honestyNotes(input: { reviewUnavailable?: boolean; entries?: EvidenceEntry[]; truncated?: boolean }): string[] {
  const notes: string[] = [];
  // An unreviewed draft ships as her answer with nothing appended. The owner's decision, 15 Dec: a
  // disclaimer about our review process is machinery in his words, and it does not make the answer
  // truer. `review_unavailable` stays in the turn record, where it is a fact about the turn.
  const issues = evidenceIssues(input.entries ?? []);
  if (issues.unreadable.length > 0) notes.push(EVIDENCE_UNREADABLE_NOTE);
  if (input.truncated === true || issues.truncated.length > 0) notes.push(EVIDENCE_TRUNCATED_NOTE);
  return notes;
}

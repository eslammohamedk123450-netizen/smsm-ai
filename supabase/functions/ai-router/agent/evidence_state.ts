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

/** The answer was never independently reviewed. */
export const REVIEW_UNAVAILABLE_NOTE = "الإجابة دي ما اتراجعتش مراجعة مستقلة قبل ما تتبعت، فاعتبرها مسودة محتاجة تأكيد.";

/** A tool ran and its result could not be read. */
export const EVIDENCE_UNREADABLE_NOTE = "خطوة أداة اشتغلت فعلًا، بس نتيجتها ما اتقريتش عندي، فالإجابة دي مش مبنية عليها.";

/** Evidence was cut to fit. */
export const EVIDENCE_TRUNCATED_NOTE = "نتيجة الأداة كانت أطول من المساحة المتاحة، فاتقري جزء منها بس، وممكن يكون فيه تفاصيل ناقصة.";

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
  if (input.reviewUnavailable === true) notes.push(REVIEW_UNAVAILABLE_NOTE);
  const issues = evidenceIssues(input.entries ?? []);
  if (issues.unreadable.length > 0) notes.push(EVIDENCE_UNREADABLE_NOTE);
  if (input.truncated === true || issues.truncated.length > 0) notes.push(EVIDENCE_TRUNCATED_NOTE);
  return notes;
}

/**
 * What a prompt is told when its evidence was cut.
 *
 * The note at the end of the answer tells the person; this tells the model that is writing it, while
 * it writes, so the answer is not confidently about a result that is not in front of it. Empty when
 * nothing was cut.
 */
export const EVIDENCE_CUT_INSTRUCTION = "ملاحظة: جزء من نتائج الأدوات اتشال عشان المساحة. ما تعتمدش على خطوة نتيجتها مش موجودة هنا، ولو الإجابة محتاجاها قول إن النتيجة ما اتقريتش كاملة.";

/** The gap instruction for a prompt, ready to append. Empty when the evidence is whole. */
export function evidencePromptGapNote(truncated: boolean): string {
  return truncated ? `\n\n${EVIDENCE_CUT_INSTRUCTION}` : "";
}

/**
 * The evidence block a prompt carries.
 *
 * A prompt that slices the serialized array cuts the JSON mid-object: the model is handed invalid
 * JSON, everything after the cut is dropped without a word, and nothing in the answer or in the
 * turn's own record says the evidence was short. That is how an answer comes to be written against
 * half its evidence while sounding complete. This keeps whole results, stops before the budget, and
 * marks the cut inside the JSON the model reads, so the omission is visible where it happened.
 */
export function evidencePromptBlock(
  entries: EvidenceEntry[],
  limit: number = EVIDENCE_CHAR_LIMIT,
): { text: string; truncated: boolean } {
  const whole = JSON.stringify(entries);
  if (whole.length <= limit) return { text: whole, truncated: false };
  const kept: EvidenceEntry[] = [];
  let used = 0;
  for (const entry of entries) {
    const cost = JSON.stringify(entry).length + 1;
    if (used + cost > limit) break;
    kept.push(entry);
    used += cost;
  }
  return {
    text: JSON.stringify({
      truncated: true,
      omitted_results: entries.length - kept.length,
      note: "The rest of the tool evidence was cut to fit this prompt. Nothing here covers a step whose result is missing, so do not describe that step as if its result were known.",
      evidence: kept,
    }),
    truncated: true,
  };
}

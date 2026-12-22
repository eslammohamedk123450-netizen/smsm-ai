// supabase/functions/ai-router/agent/evidence_state.ts
//
// What the evidence reader knows about its own gaps.
//
// Two states were silent before this module: a tool result that is not JSON (the reader parsed it,
// got nothing, and the answer was written as if the tool never ran), and evidence over the character
// budget (cut, and the answer presented the remainder as the whole picture). Both are now recorded
// and both are said out loud in one plain sentence, because an answer that hides its own gaps is
// worse than a shorter answer.

export type EvidenceEntry = { tool: string; result: string  /**
   * The tool answered that the account is not connected.
   *
   * The marker comes from the skill's own structured refusal (`fail(text, "not_connected")`), not from
   * reading its sentence: every family already returns that code, and the sentence itself says «محتاج
   * أربط ... بتاعك الأول», which a prose filter never matched. Measured 21 Dec by the reviewer: the
   * filter that looked for «مش مربوط» in tool text could not fire on the one case it existed for.
   */
  unconnected?: boolean;
};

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

/**
 * What the planner is told about a cut result. A fact for the model, never a sentence for the person.
 *
 * A result that was cut carries the mark itself - the envelope's `truncated: true` and the note that
 * says the rest is missing - so the model can see which one it is and weigh it. This line is the one
 * instruction that goes with the mark, and it is unconditional because the two budgets differ: the
 * evidence list is cut at 8,000 characters and the planner's copy at 12,000 or 16,000, so a turn whose
 * evidence was cut is not always a turn whose answer is missing anything. Telling her "your result was
 * cut" in that case would be false; telling her what a cut looks like is always true.
 *
 * What it replaces is the opposite arrangement: a sentence appended to the reply saying our result was
 * too long for our budget. That is us talking to ourselves, it reads to the person as an excuse for an
 * answer already given, and it says nothing about whether the answer was affected.
 */
export const EVIDENCE_CUT_PROMPT = "If a tool result ends with [result truncated] or carries truncated: true, you are seeing the beginning of it, not the whole. When the answer depends on the part you cannot see, say what you read and what you could not, in your own words. Never mention the cut itself, its size, or why it happened.";

/** The prompt line for a turn whose evidence was cut: the same line, or nothing to say. */
export function cutResultNoteForPlanner(truncated: boolean): string[] {
  return truncated ? [EVIDENCE_CUT_PROMPT] : [];
}

/**
 * Fit one tool result into the budget.
 *
 * A cut result is stored as a parseable envelope, not as a sliced JSON string: a sliced string is
 * invalid JSON, the reader then reports nothing at all, and the answer is written as if the tool
 * never ran. `entry: null` means there was no room left for this result at all.
 */
/**
 * The connection refusals a skill can return, from its own structured `refused` code.
 *
 * Both are the same fact - there is no account to read from - and both are already returned by the
 * families (`fail(text, "not_connected")`, `fail(text, "no_connection_service")`), so nothing has to be
 * inferred from the sentence.
 */
const CONNECTION_REFUSALS = new Set(["not_connected", "no_connection_service"]);

/**
 * Carry a skill's connection refusal onto its evidence entry as a flag.
 *
 * The sentence is not read: the code the skill returned is. A prose filter over tool text was the
 * earlier attempt and it could not fire, because the families answer «محتاج أربط ... بتاعك الأول» and
 * the filter looked for «مش مربوط» (measured 21 Dec by the reviewer).
 */
export function isConnectionRefusal(result: unknown): boolean {
  const refused = result && typeof result === "object" ? (result as { refused?: unknown }).refused : undefined;
  return typeof refused === "string" && CONNECTION_REFUSALS.has(refused);
}

export function markUnconnected(entry: EvidenceEntry | null, result: unknown): EvidenceEntry | null {
  if (!entry) return null;
  return isConnectionRefusal(result) ? { ...entry, unconnected: true } : entry;
}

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

/**
 * Nothing is appended to a reply about how it was made.
 *
 * Every note that used to be stapled here is gone on purpose, and each one has a home that is not the
 * person's text: an entry the reader could not parse is closed where the record is written
 * (`evidenceRecord`); a result that was cut is a fact for the prompt (`EVIDENCE_CUT_PROMPT`), where the
 * model can weigh it and say it in its own words; and the unreviewed fact lives in the turn record
 * (`review_unavailable`), where it is a fact about the turn rather than a paragraph about our process.
 * A reply that talks about our budget or our plumbing discredits a correct answer: on 15 Dec six of
 * them said their own read had not arrived, and the reads had landed.
 *
 * `evidenceIssues` still runs on the request row, where every one of those facts is visible to us and
 * not to him. The parameters stay so a caller can keep asking the question; the answer is always the
 * same one.
 */
export function honestyNotes(input: { reviewUnavailable?: boolean; entries?: EvidenceEntry[]; truncated?: boolean } = {}): string[] {
  return [];
}

// ---------------------------------------------------------------------------------------------
// The record one tool result leaves in the turn's evidence
// ---------------------------------------------------------------------------------------------

/**
 * The handles in a tool result, and only the handles.
 *
 * A tool that answers in a sentence still has to hand the next step the id it will need: an event just
 * created, a file just listed, a thread just read. These are the names a tool takes as input, so these
 * are the names that travel. Everything else in the data shape stays behind - a permission record, a
 * nested list, a boolean - because a field the model can read as a verdict is how «كل الصلاحيات false»
 * became a sentence about his repository on 15 Dec.
 */
const HANDLE_KEYS = new Set([
  "id", "ids", "file_id", "file_ids", "document_id", "message_id", "thread_id", "event_id",
  "draft_id", "attachment_id", "job_id", "sheet_id", "calendar_id", "folder_id", "repo",
  "repository", "full_name", "owner", "path", "url", "link", "slug",
]);

export function evidenceHandles(result: unknown): Record<string, string | string[]> {
  const source = (result as { data?: unknown } | null)?.data;
  if (!source || typeof source !== "object" || Array.isArray(source)) return {};
  const out: Record<string, string | string[]> = {};
  for (const [key, value] of Object.entries(source as Record<string, unknown>)) {
    if (!HANDLE_KEYS.has(key)) continue;
    if (typeof value === "string" && value.trim()) out[key] = value.trim();
    else if (Array.isArray(value) && value.every((entry) => typeof entry === "string")) {
      const list = (value as string[]).map((entry) => entry.trim()).filter(Boolean);
      if (list.length > 0) out[key] = list;
    }
  }
  return out;
}

/**
 * What one tool result leaves behind: the sentence it answered with, plus the handles the next step
 * needs, and nothing else.
 *
 * A tool that has a sentence is read as that sentence, and its structured fields are not sent beside
 * it. On 15 Dec github.connection_scope returned both - «عندي وصول لريبو واحد... قراءة فقط» and a data
 * shape carrying {admin:false, maintain:false, push:false...} - and the model read the booleans out loud
 * and concluded she could do nothing on the repository. Two truths in one record is one too many, and a
 * prompt cannot say which to trust: the fix is not sending the second one.
 *
 * The record is always a JSON object, whatever the tool returned. Two consumers read this string: the
 * planner's step note, which wants the sentence and nothing beside it, and the evidence list, which is
 * parsed rather than read - `evidenceIssues` decides whether a read landed by asking whether the entry
 * is an object. A bare sentence satisfies the first and fails the second: six skills that answered in a
 * sentence with no handle in it (goals.list, invites.link, company.state, contributions.mine,
 * learning.ask, calendar.list_events) were stored as that sentence, and every one of those answers was
 * told its own read had not arrived. So the sentence travels inside a record, which is what the handle
 * case already did.
 */
export function evidenceRecord(result: unknown): string {
  try {
    const spoken = typeof (result as { text?: unknown } | null)?.text === "string"
      ? String((result as { text: string }).text).trim()
      : "";
    if (spoken) {
      const handles = evidenceHandles(result);
      const record: Record<string, unknown> = Object.keys(handles).length > 0 ? { text: spoken, handles } : { text: spoken };
      // The connection marker travels inside the record as well as on the entry, because a caller that
      // carries only the serialized text (the reviewer's prompt, a probe, a stored row) would otherwise
      // read the sentence and miss the fact. It is a field, not a phrase: the sentence is not parsed.
      if (isConnectionRefusal(result)) record.unconnected = true;
      return JSON.stringify(record);
    }
    // A value is not a record: a bare string, a number or a list cannot be read back as evidence.
    if (result && typeof result === "object" && !Array.isArray(result)) return JSON.stringify(result);
    return JSON.stringify({ value: result ?? null });
  } catch {
    return JSON.stringify({ value: null, unserializable: true });
  }
}

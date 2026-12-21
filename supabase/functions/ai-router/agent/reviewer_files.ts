// supabase/functions/ai-router/agent/reviewer_files.ts
//
// The files this turn read, handed to the reviewer.
//
// Measured 21 Dec, T4: a real PDF invoice went in, the writer read it out of the prompt and answered
// with the invoice's own total and its last due date - figures that exist nowhere but in that file -
// and the reviewer refused the draft with "the current answer includes specific figures without any
// supporting evidence", then asked it to call a tool to read the file. The block the reviewer is handed
// was the list of tool results, and the file was not a tool result: the text travels in the user
// message, which the reviewer never sees. A judge that cannot see the evidence calls a correct answer
// invented, and the refusal it produces replaces an answer that was right.
//
// So the files are handed over in their own block, by name, with the same discipline the tool evidence
// gets: a file that is too long is cut and the cut is said out loud, never dropped whole. The share is
// per file, so one long document cannot push a second one out of the reviewer's view - the defect this
// module exists to fix was a judge reading part of the record and calling the rest invented.

/** The reviewer's share of the turn's files, in characters. It is a ceiling, not a target. */
export const REVIEWER_DOCUMENT_LIMIT = 8000;

/** The fewest characters one file keeps when several files share the budget. */
export const REVIEWER_DOCUMENT_MIN_SHARE = 600;

export type ReviewerFile = { name: string; text: string };

/**
 * The block that carries the turn's files to the reviewer.
 *
 * `names` is every file the turn read, so the caller can record what the review had and what it did
 * not. `truncated` is true when anything was cut - a file's body or the block itself - because a block
 * that is short without saying so is the reviewer judging half the record and calling the rest
 * invented, which is the defect this module exists to remove.
 *
 * The per-file share is a share, not the ceiling: with many files `floor(limit / count)` is below the
 * floor, and with a very large count the shares sum past the limit. The assembled block is therefore
 * measured once more at the end and cut to the limit with the cut stated, so the ceiling holds whatever
 * the number of files is.
 */
export function boundedDocumentEvidence(
  files: ReadonlyArray<ReviewerFile> | null | undefined,
): { text: string; names: string[]; truncated: boolean } {
  const usable = (files ?? [])
    .map((file) => ({ name: String(file?.name ?? "").trim() || "ملف", text: String(file?.text ?? "") }))
    .filter((file) => file.text.trim().length > 0);
  if (usable.length === 0) return { text: "", names: [], truncated: false };
  const names = usable.map((file) => file.name);
  // The head and one cut note per file are part of the budget, so the ordinary case - one file, or a
  // few - fits without a second cut that would swallow the note saying the file was short.
  const overhead = 300 + 220 * usable.length;
  const share = Math.max(REVIEWER_DOCUMENT_MIN_SHARE, Math.floor((REVIEWER_DOCUMENT_LIMIT - overhead) / usable.length));
  let truncated = false;
  const parts = usable.map((file) => {
    if (file.text.length <= share) return `[file: ${file.name}]\n${file.text}`;
    truncated = true;
    const kept = file.text.slice(0, Math.max(0, share - 120));
    return `[file: ${file.name}]\n${kept}\n[the rest of this file is not shown: it was cut to fit the reviewer's budget. The file was read; only this block is short.]`;
  });
  const head = "\n\nThe files this turn read, as the writer saw them. A figure that appears inside one of these files is grounded by that file: it is the source. Do not ask for a tool to read it again, and do not call a figure that is here unsupported.\n";
  let body = `${head}${parts.join("\n\n")}`;
  if (body.length > REVIEWER_DOCUMENT_LIMIT) {
    truncated = true;
    const note = `\n[the rest of this block is not shown: it was cut to the reviewer's budget of ${REVIEWER_DOCUMENT_LIMIT} characters. The files above were read; this block is short. Files read this turn: ${names.join(", ")}]`;
    const room = Math.max(0, REVIEWER_DOCUMENT_LIMIT - note.length);
    body = `${body.slice(0, room)}${note}`;
  }
  return { text: body, names, truncated };
}

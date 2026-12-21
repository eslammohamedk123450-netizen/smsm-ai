// supabase/functions/_shared/document_gate.ts
//
// The document gate, over all three paths that can carry a file.
//
// 21 Dec: the gate that records whether the built prompt carries the document was measuring one path of
// three. It fired only when `pendingDocument` or `documentBlock` or the `<<solina-file` envelope were
// set, and all three are built on the envelope path alone. So an attachment whose text was injected
// straight into the user message wrote no row - that is the benchmark path - and a Telegram turn, whose
// handler puts `[محتوى الملف: …]` into the message text before the router ever sees it, wrote no row
// either. A gate that covers one path of three is not a gate; it is reassurance.
//
// It also answered the wrong question. `prompt_has_block` read `systemPrompt`, and the block rides with
// the user message, so it said "no" on two turns that carried the document and sent the diagnosis the
// wrong way twice.
//
// What is here is the decision only: the facts a turn has, and the row they produce. The router calls it
// once, on every path, and the test drives it with the four shapes the three paths and a fileless turn
// actually produce.

/** The first line of a message, which is where a surface marks that it carried a file. */
export function firstLineOf(text: string): string {
  return String(text ?? "").split("\n")[0].trim();
}

/**
 * Whether the surface already folded a file into the message text.
 *
 * Only the first line counts. A person can write «[محتوى الملف: ...]» in a message of his own, and a
 * free-text search would read that as a file that arrived.
 */
export function carriedFileMarker(text: string): boolean {
  return firstLineOf(text).startsWith("[محتوى الملف:");
}

/** Where the document block sits in the user message the model is sent, and how long it is. */
export function blockPlacement(lastUserContent: string, blockHead: string): { offset: number; length: number } | null {
  if (!blockHead) return null;
  const at = String(lastUserContent ?? "").indexOf(blockHead);
  return at >= 0 ? { offset: at, length: blockHead.length } : null;
}

export interface DocumentGateFacts {
  /** The message that reached this function, as text. */
  messageText: string;
  /** The `<<solina-file` envelope was in that message. */
  envelope: boolean;
  /** A document was parsed into a block by the router. */
  parsed: boolean;
  /** Characters of block the router built and put in front of the user message. */
  blockChars: number;
  /** Characters of extracted attachment text the router appended to the user message. */
  attachmentChars: number;
  pruned: boolean;
  promptChars: number;
  /** Where the block landed in the user message, or null when it did not land. */
  placement: { offset: number; length: number } | null;
}

/**
 * The row a turn leaves, or nothing when no path carried a file.
 *
 * `block_chars` is the text that actually reached the model on this path: the block on the envelope
 * path, the extracted attachment text on the attachment path. A turn with no file writes no row, which
 * is what makes the row mean "a file was here" instead of "a document turn happened".
 */
export function documentPromptGate(facts: DocumentGateFacts): { record: boolean; fields: string } {
  const message = String(facts.messageText ?? "");
  const firstLine = firstLineOf(message);
  const fileMarker = firstLine.startsWith("[محتوى الملف:");
  // The surface folds the file into the message as a marker line and then the text, so the text that
  // reached the model is everything after that first line.
  const foldedFileChars = fileMarker ? Math.max(0, message.length - firstLine.length - 1) : 0;
  const blockChars = facts.blockChars > 0 ? facts.blockChars : facts.attachmentChars > 0 ? facts.attachmentChars : foldedFileChars;
  const record = facts.envelope || facts.parsed || blockChars > 0 || fileMarker;
  const reached = blockChars > 0;
  const fields = [
    `message_chars=${message.length}`,
    `envelope=${facts.envelope ? "yes" : "no"}`,
    `parsed=${facts.parsed ? "yes" : "no"}`,
    // The text that reached the model, whichever path put it there.
    `block_chars=${blockChars}`,
    `attachment_chars=${facts.attachmentChars}`,
    `folded_file_chars=${foldedFileChars}`,
    `file_marker=${fileMarker ? "yes" : "no"}`,
    `pruned=${facts.pruned ? "yes" : "no"}`,
    `prompt_chars=${facts.promptChars}`,
    // Measured where the block is, not where it is not: offset and length inside the user message.
    `prompt_has_block=${facts.placement ? `yes@${facts.placement.offset}+${facts.placement.length}` : "no@-1+0"}`,
    `reached_model=${reached ? "yes" : "no"}`,
  ].join(" ");
  return { record, fields };
}

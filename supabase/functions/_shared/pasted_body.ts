// The document a person pasted, taken out of his own message.
//
// A tool whose required field is the content itself (a lesson, an article, a draft) needs the text he
// sent, not a paraphrase of it and not the sentence asking for it. A small model asked to copy a long
// document into a JSON field sends {} instead: measured on 14 Dec, learning.add_material was chosen for
// a pasted study text and called with an empty input three times, and the turn died in the repeat guard.
//
// So the router takes the document out of the message itself. The rule is about shape and about the
// words a person uses when he asks for something, never about the length of a block on its own: a
// document's own headings are short lines too, and stripping them would hand a skill a lesson with its
// structure removed - and would break the split at headings that learning.add_material relies on.

/** Below this, a message is a sentence, not a document: nothing is handed over to fill a field with. */
export const PASTED_BODY_MIN_CHARS = 300;

/** A block at either end no longer than this can be the ask ("ضيف المادة دي عندي"). */
const INSTRUCTION_MAX_CHARS = 200;

/**
 * How a person words the ask. A closed list on purpose: a block is the instruction when he is telling
 * us to do something with the document, not when it happens to be short. «الدرس ١ — النيل وأصله» is a
 * heading and stays in the body; «ضيف المادة دي وابدأ اسألني» is the ask and does not.
 */
const ASK_VERB =
  /(?:^|[\s،.:])(?:ضيف|أضف|اضف|ابدأ|ابدا|عايز|عاوز|محتاج|اقرا|اقرأ|اقرالي|لخص|تلخيص|احفظ|سجّل|سجل|اعمل|اعملي|اعمليلي|حلّل|حلل|راجع|اشرح|اسألني|اسالني|قولي|وريني|خد|خدها)/iu;

function isInstructionBlock(block: string): boolean {
  return block.length <= INSTRUCTION_MAX_CHARS && ASK_VERB.test(block);
}

/**
 * The content block of the person's message, or null when the message carries none.
 *
 * Nothing is invented, summarised or reordered: the returned text is the blocks of his own message,
 * joined as he wrote them, headings and all.
 */
export function pastedBodyFrom(message: string): string | null {
  const text = String(message ?? "");
  // A sentence is not a document: below this there is nothing to hand over, and filling a content
  // field with a greeting is worse than leaving it empty.
  if (text.trim().length < PASTED_BODY_MIN_CHARS) return null;
  const blocks = text.split(/\n\s*\n/).map((block) => block.trim()).filter(Boolean);
  if (blocks.length === 0) return null;

  let start = 0;
  let end = blocks.length;
  // The ask can be at the top, at the bottom, or both. One block is never stripped when it is the only
  // one there is: a long single paragraph is a document with no ask around it.
  if (end - start > 1 && isInstructionBlock(blocks[start])) start += 1;
  if (end - start > 1 && isInstructionBlock(blocks[end - 1])) end -= 1;

  // What is left after the ask is the document, even when it is short: a skill that refuses a short
  // lesson says so in its own words, and that is better than feeding the ask into a lesson.
  const body = blocks.slice(start, end).join("\n\n").trim();
  if (body.length > 0) return body;
  return null;
}

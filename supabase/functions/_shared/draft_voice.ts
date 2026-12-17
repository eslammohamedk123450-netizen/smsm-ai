// supabase/functions/_shared/draft_voice.ts
//
// A draft is his words, so it is his gender.
//
// Measured on the live door, 17 Dec: a draft email to his manager came back with «أنا محتاجة رأيك
// ومساعدتك.» The rest of the draft was right («اللي محتاجه منك»، «أنا عارف»), so the model knows whose
// voice it is writing in - it slipped once. The draft instruction says the message is in his voice and
// now says the grammar follows it, but a rule in a prompt is a wish on a small model.
//
// This is the mechanical half, and it is safe because the boundary is known: inside the draft block
// every first-person word is his. Nothing outside the block is touched, so an ordinary answer about a
// feminine noun («الشركة محتاجة وقت») is never rewritten by this file.
//
// The boundary did not exist before this file: the marker lived in the prompt only, and the reply
// carried no way to tell the draft from the sentence around it. The instruction now asks for the
// marker, and stripDraftMarkers takes it out before a person reads anything.

export const DRAFT_OPEN = "[[suly-draft:v1]]";
export const DRAFT_CLOSE = "[[/suly-draft]]";

/**
 * First person, feminine, to first person, masculine.
 *
 * Only where the word is the speaker's: the sentence opens with it, or «أنا» stands in front of it. A
 * feminine noun keeps its own gender - «الشركة محتاجة» is not him talking about himself - and so does
 * anything the model wrote inside «».
 */
const TO_HIS_VOICE: ReadonlyArray<[RegExp, string]> = [
  [/(^|[.!؟\n،]\s*)محتاجة(?=\s+[^\s])/gu, "$1محتاج"],
  [/(أنا\s+)محتاجة(?=\s+[^\s])/gu, "$1محتاج"],
  [/(^|[.!؟\n،]\s*)قادرة(?=\s+[^\s])/gu, "$1قادر"],
  [/(أنا\s+)قادرة(?=\s+[^\s])/gu, "$1قادر"],
  [/(^|[.!؟\n،]\s*)عارفة(?=\s+[^\s])/gu, "$1عارف"],
  [/(أنا\s+)عارفة(?=\s+[^\s])/gu, "$1عارف"],
  [/(^|[.!؟\n،]\s*)متأكدة(?=\s+[^\s])/gu, "$1متأكد"],
  [/(أنا\s+)متأكدة(?=\s+[^\s])/gu, "$1متأكد"],
  [/(^|[.!؟\n،]\s*)فاكرة(?=\s+[^\s])/gu, "$1فاكر"],
  [/(أنا\s+)فاكرة(?=\s+[^\s])/gu, "$1فاكر"],
  [/(^|[.!؟\n،]\s*)شايفة(?=\s+[^\s])/gu, "$1شايف"],
  [/(أنا\s+)شايفة(?=\s+[^\s])/gu, "$1شايف"],
];

/** The draft block in a reply, when the model marked one. */
export function draftBlock(text: string): { before: string; draft: string; after: string } | null {
  const raw = String(text ?? "");
  const open = raw.indexOf(DRAFT_OPEN);
  if (open < 0) return null;
  const close = raw.indexOf(DRAFT_CLOSE, open + DRAFT_OPEN.length);
  if (close < 0) return null;
  return {
    before: raw.slice(0, open),
    draft: raw.slice(open + DRAFT_OPEN.length, close),
    after: raw.slice(close + DRAFT_CLOSE.length),
  };
}

/** The reply with the draft in his voice, and the markers gone. Untouched when no draft is marked. */
export function draftInHisVoice(text: string): { text: string; changed: string[]; marked: boolean } {
  const block = draftBlock(text);
  if (!block) return { text: String(text ?? ""), changed: [], marked: false };
  const changed: string[] = [];
  let draft = block.draft;
  for (const [pattern, replacement] of TO_HIS_VOICE) {
    const next = draft.replace(pattern, replacement);
    if (next !== draft) changed.push(pattern.source);
    draft = next;
  }
  const joined = `${block.before}${draft}${block.after}`;
  return { text: stripDraftMarkers(joined), changed, marked: true };
}

/** The markers are machinery: they never reach a person. */
export function stripDraftMarkers(text: string): string {
  return String(text ?? "")
    .replaceAll(DRAFT_OPEN, "")
    .replaceAll(DRAFT_CLOSE, "")
    .trim();
}

/**
 * A first-person feminine form in a reply that carries no draft block.
 *
 * Not a guard: it changes nothing. It is the counter that answers whether the marker is being written
 * at all - a guard that fires on 30% of drafts looks exactly like a guard that fires on 100% of them
 * until someone counts. The owner asked for the number, not an estimate.
 */
export function feminineFirstPersonWithoutBlock(text: string): boolean {
  const raw = String(text ?? "");
  if (draftBlock(raw) !== null) return false;
  return /(?:^|[.!؟\n،]\s*|أنا\s+)(?:محتاجة|قادرة|عارفة|متأكدة|فاكرة|شايفة)(?=\s+[^\s])/u.test(raw);
}

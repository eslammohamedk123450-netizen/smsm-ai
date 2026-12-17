// supabase/functions/_shared/served_answer.ts
//
// The one step between a composed answer and the person reading it.
//
// Four filters grew at this exit, each for a real leak, and each answered the same question its own
// way: identity_filter drops the sentences that name a model, plumbing replaces the whole answer when
// any sentence talks about our machinery, figure_guard refuses an answer outright, leak_guard redacts
// an address. Three of them either pass machinery through - because they do not know the word - or
// throw away an answer that was mostly good because one sentence was bad.
//
// On 14 Dec that cost a real picture: the image branch composed «اتفضل الصورة» with our own signed
// storage URL, `hasPlumbing` matched the word "supabase" inside the URL, and the person was told the
// request failed while the file sat in his library. A URL is an address, not prose. The words inside
// one are never the assistant talking about itself.
//
// So this is the single serving step, and it holds three rules:
//
//   1. Remove the sentence, keep the answer. Only when nothing survives does a sentence replace it,
//      and the sentence says what actually happened.
//   2. A URL is never machinery. Every URL comes out before the question is asked, so our own storage
//      link and his own data can never turn a good answer into a failure.
//   3. A marker that was written for a model is never read by a person: the evidence digest's
//      NO USABLE SOURCE and the [[suly-*]] control markers are removed like machinery, because they
//      are the same thing - words from the inside that reached the outside.
//
// A clean answer is returned untouched. This step never reflows, rewrites or shortens an answer that
// carries nothing it is looking for.

import {
  EMPTY_REPLY,
  fixCodeSwitch,
  hasPlumbing,
  isDataLine,
  PLAIN_FAILURE,
  READ_WORKED_NO_ANSWER,
  stripControlBlocks,
} from "./plumbing.ts";

/** Words that are a message to a model, never to a person. */
const SENTINELS: ReadonlyArray<RegExp> = [
  /\bNO\s+USABLE\s+SOURCE\b/iu,
  /\[\[suly-[^\]\n]*\]\]/iu,
];

/** Whether this text carries a marker that was meant for a model. */
export function carriesSentinel(text: string): boolean {
  return SENTINELS.some((pattern) => pattern.test(String(text ?? "")));
}

/**
 * The text with the markers that were written for a model taken out, and nothing else touched.
 *
 * A marker is a word for a model, never for a person: on 17 Dec two of six drafts began with
 * «[[suly-draft:v1]]», an internal tag from the instruction block, and a person who forwards that
 * draft to his manager forwards the tag. `serveAnswerDetailed` drops the whole unit that carries one,
 * which is right for a line that is nothing but machinery. A path that is not the serving step - the
 * router's JSON door - needs the same rule without the rest of it, so the marker comes out of the
 * line and the words around it stay.
 */
export function stripModelMarkers(text: string): string {
  const source = String(text ?? "");
  if (!carriesSentinel(source)) return source;
  return source
    .replace(/\[\[suly-[^\]\n]*\]\]/giu, "")
    .replace(/^[ \t]+/gmu, "")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

/**
 * What a person reads when the answer they were sent held nothing but our machinery or our markers.
 *
 * Not «حصلت مشكلة»: on a turn where the search simply found nothing, nothing failed. Saying that is
 * true, and it is the difference between an outage and an empty search.
 */
export const NOTHING_TO_SAY =
  "مالقيتش حاجة أقولها على السؤال ده من اللي عندي. اسألني بطريقة تانية وأنا أدور تاني.";

const URL_PATTERN = /https?:\/\/[^\s<>"')\]]+/giu;

export type ServeOptions = {
  /** The turn read from his own account and the read worked: a replaced answer must say so. */
  readWorked?: boolean;
};

export type ServedAnswer = {
  /** What the person reads. */
  text: string;
  /** The units removed, in order, so a test can prove the removal and not only the result. */
  dropped: string[];
};

/**
 * The units an answer is made of: its lines when it has any, its sentences otherwise.
 *
 * A line is the unit for a list, because a list item is one thing the person reads. A sentence is the
 * unit for prose. Splitting a list into sentences would cut one item's own name in half.
 */
function unitsOf(text: string): string[] {
  if (text.includes("\n")) return text.split("\n").map((line) => line.trim()).filter(Boolean);
  return text.split(/(?<=[.!؟])\s+/u).map((sentence) => sentence.trim()).filter(Boolean);
}

/** Machinery, judged with every URL taken out: an address is not a sentence about us. */
function isMachinery(unit: string): boolean {
  return hasPlumbing(unit.replace(URL_PATTERN, " "));
}

/**
 * The answer a person reads, with the sentences that were never for them removed.
 *
 * `readWorked` changes only the sentence served when nothing survives: a turn that read his account
 * says the read worked and the answer could not be written, and a turn that failed says it failed.
 */
export function serveAnswerDetailed(text: string, options: ServeOptions = {}): ServedAnswer {
  const clean = stripControlBlocks(String(text ?? "")).trim();
  if (!clean) return { text: EMPTY_REPLY, dropped: [] };

  const units = unitsOf(clean);
  const kept: string[] = [];
  const dropped: string[] = [];
  let sentinelDropped = false;
  let machineryDropped = false;

  for (const unit of units) {
    // His own data is never ours to censor: a mail subject that says "Edge Function" is his mail.
    if (isDataLine(unit)) {
      kept.push(unit);
      continue;
    }
    if (carriesSentinel(unit)) {
      sentinelDropped = true;
      dropped.push(unit);
      continue;
    }
    if (isMachinery(unit)) {
      machineryDropped = true;
      dropped.push(unit);
      continue;
    }
    kept.push(unit);
  }

  // Nothing to remove: the answer is returned exactly as it was composed.
  if (dropped.length === 0) return { text: fixCodeSwitch(clean), dropped: [] };

  const joined = kept.join(clean.includes("\n") ? "\n" : " ").replace(/[ \t]{2,}/gu, " ").trim();
  // A fragment shorter than this is not an answer; the honest sentence is better than a stub.
  if (joined.replace(/[^\p{L}\p{N}]/gu, "").length >= 12) {
    return { text: fixCodeSwitch(joined), dropped };
  }
  if (options.readWorked) return { text: READ_WORKED_NO_ANSWER, dropped };
  if (sentinelDropped && !machineryDropped) return { text: NOTHING_TO_SAY, dropped };
  return { text: PLAIN_FAILURE, dropped };
}

/** The answer a person reads. See `serveAnswerDetailed` for the removal list. */
export function serveAnswer(text: string, options: ServeOptions = {}): string {
  return serveAnswerDetailed(text, options).text;
}

// supabase/functions/_shared/price_answer.ts
//
// A price answer is a number and the page it came from, in one sentence.
//
// The failure this file exists for, measured on the live build on 16 Dec: the price block gives every
// line a URL and tells the model, in the block's own words, that every number it writes must appear on
// the same line as its link. The reply printed the number with no link at all. So the missing half was
// never the source - the source was there and was dropped - and another instruction would be the third
// time the same sentence was asked for. This is a check on the composed sentence instead, after the
// model has written it.
//
// Two outcomes, and no third. A price figure with no link on its line takes the link of the source line
// its number came from. A price figure that appears in no source line loses its sentence, because there
// is no page behind it to point at and a number nobody can check is the confident answer this whole
// path is built to refuse.
//
// What it deliberately does not touch: prose that carries a number and no currency ("الآيفون 17 نزل
// مصر"), a sentence that already carries a link, and any figure shorter than three digits, which
// `numbersIn` leaves alone because a two-digit number in a sentence is a count, not a price.

import { numbersIn } from "./freshness.ts";
import { normalizeDigits } from "./source_dates.ts";

export type PriceFigure = { value: string; url: string };

/** A url in the sentence: what makes the number checkable by the person reading it. */
const LINK = /https?:\/\/\S+/iu;
/** A currency word, which is what makes a number in a sentence a price claim rather than a count. */
const CURRENCY = /(?:جنيه|جنية|جنيهًا|ج\.م|\bEGP\b|\bLE\b|\bL\.E\b|دولار|\bUSD\b|يورو|\bEUR\b)/iu;
/** Sentence ends and line breaks, kept so the answer's own shape survives the check. */
const SPLIT = /((?<=[.!?؟])\s+|\n+)/u;

/** A figure compared as its digits: 45,000 and 45000 are the same number written two ways. */
const bare = (value: string): string => String(value ?? "").replace(/[,٬\s]/gu, "").trim();

/** The sentence a turn gets when every price sentence it wrote had no source behind it. */
export const PRICE_NO_LINKED_SOURCE_SENTENCE =
  "مفيش رقم سعر أقدر أنقله من مصدر، ومش هقول رقم من دماغي.";

export type PriceLinkResult = {
  text: string;
  /** Sentences that took the link of the source line their number came from. */
  rewritten: number;
  /**
   * Sentences whose price appeared in no source line. The sentence stays in the reply and the caller
   * adds the unconfirmed line: the count is of sentences *flagged*, not of text removed. It was called
   * `dropped` until 21 Dec, and the name sent an investigation to the wrong stage for a night: the row
   * said `dropped=1` while the sentence was still there, and the cut that actually removed it was the
   * freshness gate. A counter that names an action must name the action that happened.
   */
  unconfirmed: number;
  /** Every sentence was dropped, so the caller owes the person an honest line instead of silence. */
  emptied: boolean;
};

/**
 * Hold the answer's price sentences against the block's own list, and repair or drop each one.
 *
 * `figures` is the block's `figures` field: the prices it offered and the url each came from. An empty
 * list means the block offered no price at all - every number it found came from a page a person would
 * not take a price from - and then no price sentence may survive: there is no page to point at, so a
 * sentence carrying one is dropped rather than shipped with a number nobody can check.
 */
export function ensureFiguresCarryTheirLink(
  content: string,
  figures: readonly PriceFigure[],
): PriceLinkResult {
  // A url is a url when it has something in it after trimming. A figure whose url is a space passed
  // `length > 0`, reached `urls`, and `join` printed it as nothing: that is the «()» measured on v552,
  // a frame around an address that was never there.
  const known = figures.filter((figure) => bare(figure.value).length > 0 && String(figure.url ?? "").trim().length > 0);
  const urlOf = new Map(known.map((figure) => [bare(figure.value), String(figure.url).trim()]));
  // The numbers that were offered at all, link or no link: a figure that matched and carries no usable
  // url is not a reason to print an empty frame. The number stays as the model wrote it - «()» is worse
  // than a number with no link, because it promises a page that does not exist.
  const offered = new Set(figures.map((figure) => bare(figure.value)).filter((value) => value.length > 0));

  const parts = String(content ?? "").split(SPLIT);
  const kept: string[] = [];
  let rewritten = 0;
  let unconfirmed = 0;
  for (const part of parts) {
    // The separators are kept as they were: this check repairs sentences, it does not reflow an answer.
    if (part.length === 0 || SPLIT.test(part) || /^\s+$/u.test(part)) {
      kept.push(part);
      continue;
    }
    // Arabic-Indic digits are the same figure: ٤٥٬٠٠٠ جنيه is 45,000 جنيه, and a check that only reads
    // ASCII would keep the one shape a model writes when it is being careful about register.
    const numbers = numbersIn(normalizeDigits(part));
    if (numbers.length === 0 || LINK.test(part)) {
      kept.push(part);
      continue;
    }
    const urls = [...new Set(numbers.map((number) => urlOf.get(bare(number))).filter((url): url is string => Boolean(url)))];
    if (urls.length > 0) {
      rewritten += 1;
      // A link the model wrote and left empty goes with the rewrite. `[53.80 جنيه]()` is the shape a
      // model writes when it knows a number wants a link and has none: `LINK` requires an http url, so
      // this sentence counts as one with no link, the real url is added after it, and the empty pair
      // stays on screen - «()» in the middle of an answer, measured on v552. The same repair takes a
      // bare «()» and «(  )». This is the same guard finishing its own job, not a second one.
      const repaired = part
        .replace(/\[([^\]]*)\]\(\s*\)/gu, "$1")
        .replace(/\(\s*\)/gu, "")
        .replace(/[ \t]{2,}/gu, " ")
        .trimEnd();
      kept.push(`${repaired} (${urls.join(" , ")})`);
      continue;
    }
    // It was offered, and the page behind it has no address to print. Leave the sentence exactly as it
    // was written: no link, and no empty pair standing where a link should be.
    if (numbers.some((number) => offered.has(bare(number)))) {
      kept.push(part);
      continue;
    }
    // A number that matches no source line is only dropped when the sentence is a price claim. A
    // sentence without a currency word is prose that happens to carry a number, and cutting it would be
    // this guard editing an answer it has no evidence about.
    if (!CURRENCY.test(part)) {
      kept.push(part);
      continue;
    }
    // The sentence keeps its words. Deleting a price claim because its row is missing is how a reply
    // came back as "()" with a source list under it: the number was wrong to ship, and the answer that
    // replaced it said nothing at all. The guard's job is to say the number is not confirmed, which the
    // caller does with one line; it is not to edit the answer down to silence.
    unconfirmed += 1;
    kept.push(part);
  }
  const text = kept.join("").trim();
  return { text, rewritten, unconfirmed, emptied: text.length === 0 };
}

/**
 * The reply keeps its words and gains one line saying the figure is not confirmed.
 *
 * Owner's decision, 17 Dec: a guard may not empty the body. A price answer with a figure and no row
 * behind it came back as "()" and a source list - the number was unsafe to ship and the replacement
 * said nothing, which teaches the reader that the system is broken rather than that the number is
 * soft. Only the leak guard erases, because a leak is our structure reaching a stranger, not a
 * figure someone can check and correct.
 */
export function withUnconfirmedFigureNote(answer: string, note: string): string {
  const body = String(answer ?? "").trim();
  const line = String(note ?? "").trim();
  if (!line) return body;
  return body.length === 0 ? line : `${body}\n\n${line}`;
}

/**
 * Empty parentheses are a hole in a sentence, not a citation.
 *
 * «()» is what a link slot looks like after the link was taken out of it, and in Arabic prose it reads
 * as a typing fault. The frame is removed and the sentence around it is left alone.
 */
export function stripEmptyParens(answer: string): string {
  return String(answer ?? "")
    .replace(/\(\s*\)/gu, "")
    .replace(/\(\s*[،,]?\s*\)/gu, "")
    .replace(/[ \t]{2,}/gu, " ")
    .replace(/[ \t]+\n/gu, "\n")
    // Only the start of the reply: a removed frame at the front leaves one space, and trimming every
    // line would eat the indentation a list depends on.
    .replace(/^[ \t]+/u, "")
    // A frame taken out mid-sentence leaves a space before the full stop it sat next to.
    .replace(/[ \t]+([.،؛:!؟?])/gu, "$1");
}

export type FigureRowVerdict = {
  /** What to serve: the answer untouched, or the honest sentence. */
  text: string;
  replaced: boolean;
  /** The first unbacked figure, for the gate row. */
  figure: string | null;
};

/**
 * A price figure that no row backs is not an answer.
 *
 * On 16 Dec the chat route served «السعر اللي طلع عندي النهاردة من موقع الأسبوع: 52.49 جنيه للدولار.»
 * with no source row and no link: the price gate lived inside the agent block, and the chat route
 * never enters it. The rule belongs at the serve point, on every route, and it reads rows: a number
 * is allowed only when one of the rows behind the turn carries it.
 *
 * With no rows at all - the chat route cannot search today - every price answer becomes the honest
 * sentence. That is the intended cost: a temporary "I have no sourced figure" beats an invented
 * number someone builds on.
 */
export function figuresMustHaveRows(answer: string, rows: readonly string[]): FigureRowVerdict {
  const text = String(answer ?? "");
  const rowText = rows.map((row) => normalizeDigits(String(row ?? ""))).join("\n");
  const backed = new Set(numbersIn(rowText).map((number) => bare(number)));
  for (const part of text.split(SPLIT)) {
    if (!part.trim() || !CURRENCY.test(part)) continue;
    const numbers = numbersIn(normalizeDigits(part));
    if (numbers.length === 0) continue;
    if (numbers.some((number) => backed.has(bare(number)))) continue;
    return { text: PRICE_NO_LINKED_SOURCE_SENTENCE, replaced: true, figure: numbers[0] };
  }
  return { text, replaced: false, figure: null };
}

/**
 * The price gate, with the file the person sent counted as a source.
 *
 * At 23:30 on 16 Dec a turn carried an invoice and asked for its total and last payment date. The
 * answer named the invoice's own amount and dates, and this gate - which knew only about search rows,
 * and the chat route has none - deleted it and served «مفيش رقم سعر أقدر أنقله من مصدر». The number
 * came from the document the person attached, so the document is a row.
 *
 * A file that arrived and produced no text is not a licence to state a number: the gate still runs, and
 * when it would delete, the sentence names the real cause - the file could not be read - instead of
 * blaming the source. Owner's decision, 17 Dec: no true answer cut, and no number without a source
 * through, and the words have to tell the reader which of the two happened.
 */
export const PRICE_IN_UNREADABLE_FILE_SENTENCE =
  "الرقم ده جوه الملف اللي عندي، ومقدرتش أقرا الملف.";

/**
 * The same sentence, naming the file when its name is known.
 *
 * «الملف اللي بعته» claimed something the row does not establish: the file may be a document stored in
 * an earlier turn. The name is what tells the reader which file, so it is used whenever there is one,
 * and «اللي عندي» is the honest fallback. Review, 17 Dec.
 */
export function unreadableFileSentence(fileName?: string | null): string {
  const name = String(fileName ?? "").trim();
  if (!name) return PRICE_IN_UNREADABLE_FILE_SENTENCE;
  return `الرقم ده جوه الملف «${name}»، ومقدرتش أقرا الملف.`;
}

export function figuresMustHaveRowsWithAttachments(
  answer: string,
  attachmentTexts: readonly string[],
  attachmentCount: number,
  fileName?: string | null,
): { verdict: FigureRowVerdict; unreadableFile: boolean; rows: number } {
  const rows = attachmentTexts.map((text) => String(text ?? "")).filter((text) => text.trim().length > 0);
  const unreadableFile = attachmentCount > 0 && rows.length === 0;
  const verdict = figuresMustHaveRows(answer, rows);
  if (unreadableFile && verdict.replaced) {
    return { verdict: { ...verdict, text: unreadableFileSentence(fileName) }, unreadableFile: true, rows: 0 };
  }
  return { verdict, unreadableFile, rows: rows.length };
}

/**
 * Every piece of evidence this turn carries, in one list.
 *
 * The gate used to know one source at a time, and every new one was a new branch that could be
 * forgotten: the invoice on T4 sat in reference_documents while the gate saw zero rows and deleted a
 * correct summary. So the sources are counted here, once - attachments on the turn, and the document
 * stored for the conversation - and the gate asks only whether this list is empty. A new source is one
 * more spread into this function, not a new branch in the gate.
 */
export function turnEvidenceRows(input: {
  attachmentTexts?: readonly string[];
  documentTexts?: readonly string[];
}): string[] {
  return [...(input.attachmentTexts ?? []), ...(input.documentTexts ?? [])]
    .map((text) => String(text ?? ""))
    .filter((text) => text.trim().length > 0);
}

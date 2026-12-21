// supabase/functions/_shared/price_sentence.ts
//
// The price answer is a sentence the code writes, from the row it kept.
//
// The failure this file replaces, measured on the live build on 21 Dec, v667 turn `83155bd9`: the model
// wrote a price, the figure gate rewrote the sentence onto its link, the freshness band cut the sentence,
// and what reached the person was «(url)» under a sources line. Three guards edited the model's answer and
// the answer that came out said nothing. Editing a model's sentence is what produced that; a sentence built
// from the row cannot lose its figure, because the figure is its input.
//
// So on the price path the sentence is composed here, from four facts that all come from the kept row:
// the figure, its unit, the source, and the date the source states. The model has no say in it. What has no
// row behind it is not said at all, and a turn with no sourced figure says exactly that instead of nothing.
//
// Owner's ruling, 21 Dec: «مسار السعر مابيعديش على freshness_gate، والجملة بتتبنى من {الرقم، الوحدة،
// المصدر، تاريخ المصدر}، واللي مالوش مصدر ميتقالش.»

import { readableDate } from "./freshness.ts";
import { collectSourceDates } from "./source_dates.ts";

/** One offered price and the page it came from. The shape the block and the search list both produce. */
export type PriceSentenceFigure = { value: string; url: string };

/** One kept row: the page, what it is called, and the date the search said it was published, or "". */
export type PriceSentenceRow = { url: string; title: string; published: string };

/**
 * The sentence a price turn gets when no kept row carries a number.
 *
 * It says the two things that are true: there is no figure I can stand behind, and I am not going to
 * invent one. It is not «مفيش رقم سعر أقدر أنقله من مصدر» - that one is for a turn that searched and
 * had no page at all; this one is about the number, and it is served on the price path itself.
 */
/** The whole page check, all pages together. */
export const PRICE_PAGE_BUDGET_MS = 6000;

export const PRICE_NO_FIGURE_SENTENCE =
  "مفيش رقم سعر موثوق في المصادر اللي رجعت، ومش هقول رقم من دماغي.";

export type PriceSentenceResult = {
  text: string;
  /** `figure` one sourced price, `range` two that differ, `none` nothing to state. */
  kind: "figure" | "range" | "none";
  /**
   * Every figure the sentence states, in the order it states them, with the source and the source's date
   * at the same index. A range sentence states two, and a row that recorded only the first said one
   * number for an answer that carried two - owner's ruling, 21 Dec.
   */
  figures: string[];
  sources: string[];
  dates: string[];
  /** The first of each, for the gate row and the sentence's own tests. */
  figure: string | null;
  source: string | null;
  date: string | null;
};

/**
 * One normaliser, and every comparison goes through it: Arabic-Indic digits to ASCII, the Arabic decimal
 * separator to a full stop, and the thousands separators out. Measured 21 Dec by the owner on the live
 * replies: they are written in Arabic digits («٥٠٫٨٥», «٤١٠٠», «٥٧٩٠»), so a page normalised and a figure
 * that is not is a comparison that never matches in production and always matches in a Latin test.
 */
const normalizeNumber = (value: string): string => String(value ?? "")
  .replace(/[٠-٩]/gu, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
  .replace(/[۰-۹]/gu, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
  .replace(/٫/gu, ".")
  .replace(/[,٬\s]/gu, "")
  .trim();

/** A figure compared as its digits: 45,000 and 45000 are the same number written two ways. */
const bare = (value: string): string => normalizeNumber(value);

/**
 * The figure appears on the page as a number of its own.
 *
 * A plain `includes` matched «٢٠» inside «2026-12-21», which is the whole of the defect the owner found:
 * the dollar answer served «20 جنيه» out of a date. So a hit counts only when the characters on both
 * sides of it are not digits.
 */
const appearsAsNumber = (haystack: string, needle: string): boolean => {
  if (needle.length === 0) return false;
  const isDigit = (character: string): boolean => character.length === 1 && character >= "0" && character <= "9";
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at < 0) return false;
    const before = at > 0 ? haystack[at - 1] : "";
    const after = haystack[at + needle.length] ?? "";
    if (!isDigit(before) && !isDigit(after)) return true;
    from = at + 1;
  }
};

/**
 * The source as a person reads it.
 *
 * The host, not the page title: «الدولار يسجل 54.02 جنيه اليوم» is a headline about the number, and
 * naming it as the source tells the reader nothing about who stands behind it. The title is the fallback
 * only when the address does not parse, because an unnamed source is still better than no sentence.
 */
const sourceNameOf = (row: PriceSentenceRow): string => {
  const url = String(row.url ?? "").trim();
  try {
    const host = new URL(url).host.replace(/^www\./u, "").trim();
    if (host.length > 0) return host;
  } catch {
    // Not an address; fall through to the title.
  }
  return String(row.title ?? "").trim().slice(0, 60);
};

/**
 * One figure with its source and the source's date.
 *
 * A row with no date gets no date and says so. Owner's rule, 21 Dec: a date is a fact like a price, and
 * the clock is not a source - so a page that states no date licenses no date, and the reader is told the
 * one thing that is true instead of being handed today's date wearing the page's name.
 */
/**
 * The row's date as YYYY-MM-DD, or "" when the row states none this module can read.
 *
 * The published field arrives in whatever shape the search engine wrote it - `2026-12-20`, a full
 * timestamp with a `Z` or an offset, `20 Dec 2026`, `20/12/2026` - and `readableDate` passes through
 * anything that is not a plain date, which put `2026-12-20T10:00:00Z` inside an Arabic sentence. The one
 * reader for all of those shapes already exists in `source_dates.ts`; this path asks it rather than
 * growing a second parser. Owner's ruling, 21 Dec: no raw timestamp inside an Arabic sentence, and no
 * «بتاريخ غير معروف» - a date nobody can read is the no-date branch.
 */
const dateOf = (row: PriceSentenceRow): { date: string; clear: boolean } => {
  const found = collectSourceDates(String(row.published ?? ""))[0];
  return found ? { date: found.date, clear: found.clear } : { date: "", clear: true };
};
const isoDateOf = (row: PriceSentenceRow): string => dateOf(row).date;

const sentenceFor = (figure: string, row: PriceSentenceRow): string => {
  const source = sourceNameOf(row);
  const url = String(row.url ?? "").trim();
  const found = dateOf(row);
  const date = found.date;
  // A numeric-only date is stated with its doubt, not as a fact. Owner's ruling, 21 Dec: «١٢/٠٥» read as
  // «١٢ مايو» in full confidence is a wrong number wearing a date, because it may be 5 December. The flag
  // comes from the one date reader, not from a second guess here.
  const dateClause = date.length > 0
    ? found.clear
      ? ` بتاريخ ${readableDate(date)}`
      : ` بتاريخ ${readableDate(date)} (تاريخ رقمي قد يكون شهر/يوم)`
    : "، ومن غير تاريخ ظاهر على الصفحة";
  const link = url.length > 0 ? ` (${url})` : "";
  const from = source.length > 0 ? ` من ${source}` : "";
  return `${figure} جنيه${from}${dateClause}${link}.`;
};

/**
 * The sentence a price turn serves, built from the rows the turn kept.
 *
 * Every figure is held to a row: a number whose page is not in the list is not stated, because a figure
 * with no source is the one thing this path exists to refuse. Two different figures on two sources are
 * said as two, with each one's source - the difference is information, and one of the two picked silently
 * is the guess a person cannot see.
 */
export function buildPriceSentence(input: {
  figures: readonly PriceSentenceFigure[];
  rows: readonly PriceSentenceRow[];
}): PriceSentenceResult {
  const rows = (input.rows ?? []).filter((row) => String(row?.url ?? "").trim().length > 0);
  const rowByUrl = new Map(rows.map((row) => [String(row.url).trim(), row]));
  const sourced: Array<{ value: string; row: PriceSentenceRow }> = [];
  const seen = new Set<string>();
  for (const figure of input.figures ?? []) {
    const value = String(figure?.value ?? "").trim();
    if (value.length === 0) continue;
    const row = rowByUrl.get(String(figure?.url ?? "").trim());
    if (!row) continue;
    const key = bare(value);
    if (seen.has(key)) continue;
    seen.add(key);
    sourced.push({ value, row });
  }
  if (sourced.length === 0) {
    return { text: PRICE_NO_FIGURE_SENTENCE, kind: "none", figures: [], sources: [], dates: [], figure: null, source: null, date: null };
  }
  const first = sourced[0];
  if (sourced.length === 1) {
    return {
      text: sentenceFor(first.value, first.row),
      kind: "figure",
      figures: [first.value],
      sources: [sourceNameOf(first.row)],
      dates: [isoDateOf(first.row)],
      figure: first.value,
      source: sourceNameOf(first.row) || null,
      date: isoDateOf(first.row) || null,
    };
  }
  // Two figures that differ: the range sentence, and each number keeps its own page. More than two
  // would be a list, and a list of prices is not an answer to «بكام».
  const two = sourced.slice(0, 2);
  const parts = two.map((entry, index) => {
    const sentence = sentenceFor(entry.value, entry.row).replace(/\.$/u, "");
    return index === 0 ? sentence : `و${sentence}`;
  });
  return {
    text: `الرقمين مختلفين: ${parts.join("، ")}.`,
    kind: "range",
    figures: two.map((entry) => entry.value),
    sources: two.map((entry) => sourceNameOf(entry.row)),
    dates: two.map((entry) => isoDateOf(entry.row)),
    figure: two[0].value,
    source: sourceNameOf(two[0].row) || null,
    date: isoDateOf(two[0].row) || null,
  };
}

/**
 * The figures whose own page, opened, states them.
 *
 * Owner's ruling, 21 Dec, after the harness gate served «20 جنيه من cbe.org.eg» for the dollar: the
 * snippet is not a source, the page is. Every guard built that day passed - a source, a date, a row, a
 * sentence written by code - and the number came from a search snippet of a page that carries no number
 * at all (cbe.org.eg returns 200 with 269 bytes of a JS shell). A number nobody can check is a claim, so
 * a figure is stated only when the page its row cites, opened, contains it. A page that does not open, or
 * opens without the figure, keeps its place in the sources list and gives no number.
 */
export async function figuresOnTheirPage(input: {
  figures: readonly PriceSentenceFigure[];
  rows: readonly PriceSentenceRow[];
  /** The page behind a url as text, or null when it does not open. */
  readPage: (url: string) => Promise<string | null>;
  /**
   * The whole page check's budget, not one page's. Five pages fetched one after another inside a turn is
   * five round trips on the turn's own clock; the owner's ruling of 21 Dec is a single cap for all of
   * them, and a page that misses it gives no figure rather than holding the turn open.
   */
  budgetMs?: number;
}): Promise<PriceSentenceFigure[]> {
  const budgetMs = Number(input.budgetMs ?? PRICE_PAGE_BUDGET_MS);
  const rows = (input.rows ?? []).filter((row) => String(row?.url ?? "").trim().length > 0);
  const known = new Set(rows.map((row) => String(row.url).trim()));
  const wanted = (input.figures ?? [])
    .map((figure) => ({ figure, url: String(figure?.url ?? "").trim(), value: bare(String(figure?.value ?? "")) }))
    .filter((entry) => entry.url.length > 0 && known.has(entry.url) && entry.value.length > 0);
  if (wanted.length === 0) return [];
  // The pages are fetched together, under one deadline for all of them: a page that is still open when the
  // budget runs out gives no figure, and the turn is not held open waiting for it.
  const urls = [...new Set(wanted.map((entry) => entry.url))];
  let timer: ReturnType<typeof setTimeout> | null = null;
  const expired = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), budgetMs);
  });
  const fetchOne = async (url: string): Promise<string | null> => {
    try {
      return await input.readPage(url);
    } catch {
      return null;
    }
  };
  const settled = await Promise.all(
    urls.map(async (url) => [url, await Promise.race([fetchOne(url), expired])] as const),
  );
  if (timer !== null) clearTimeout(timer);
  const pages = new Map<string, string | null>(settled);
  const kept: PriceSentenceFigure[] = [];
  for (const entry of wanted) {
    const page = pages.get(entry.url) ?? null;
    if (page === null) continue;
    // The page's digits, read the way the figure was, and the figure has to be a number of its own.
    if (appearsAsNumber(normalizeNumber(page), entry.value)) kept.push(entry.figure);
  }
  return kept;
}

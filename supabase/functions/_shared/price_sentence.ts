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
export const PRICE_NO_FIGURE_SENTENCE =
  "مفيش رقم سعر موثوق في المصادر اللي رجعت، ومش هقول رقم من دماغي.";

export type PriceSentenceResult = {
  text: string;
  /** `figure` one sourced price, `range` two that differ, `none` nothing to state. */
  kind: "figure" | "range" | "none";
  /** The figure the sentence states, for the gate row. */
  figure: string | null;
  /** The source the figure came from, as a person reads it. */
  source: string | null;
  /** The source's own date, as YYYY-MM-DD, or null when the row states none. */
  date: string | null;
};

/** A figure compared as its digits: 45,000 and 45000 are the same number written two ways. */
const bare = (value: string): string => String(value ?? "").replace(/[,٬\s]/gu, "").trim();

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
const sentenceFor = (figure: string, row: PriceSentenceRow): string => {
  const source = sourceNameOf(row);
  const url = String(row.url ?? "").trim();
  const date = String(row.published ?? "").trim();
  const dateClause = date.length > 0
    ? ` بتاريخ ${readableDate(date)}`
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
    return { text: PRICE_NO_FIGURE_SENTENCE, kind: "none", figure: null, source: null, date: null };
  }
  const first = sourced[0];
  const firstDate = String(first.row.published ?? "").trim();
  if (sourced.length === 1) {
    return {
      text: sentenceFor(first.value, first.row),
      kind: "figure",
      figure: first.value,
      source: sourceNameOf(first.row) || null,
      date: firstDate.length > 0 ? firstDate : null,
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
    figure: two[0].value,
    source: sourceNameOf(two[0].row) || null,
    date: String(two[0].row.published ?? "").trim() || null,
  };
}

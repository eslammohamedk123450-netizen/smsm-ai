// supabase/functions/_shared/price_verdict.ts
//
// What a price answer owes the person, decided from the rows rather than from her sentence.
//
// Two failures, one morning apart, on the same question. First: five links and no price at all, on a turn
// where the price search came back empty and the turn fell through to the general search -
// «الأسعار دي ممكن تختلف من بنك لآخر وبتتحدث يوميًا. المصادر:» with rows dated 2024-09 to 2026-11-29. Then:
// a number from a shop with no link. Both are the same shape - a fact in the answer with nothing behind it
// that a person can open.
//
// So the verdict is one of three, and every one of them is a statement about the rows:
//   - no row carried a price: say no live price could be reached, and no number;
//   - the newest price is not today's: say the date it carries, in the same breath;
//   - today's price is in hand: say nothing extra.
//
// It never reads his words. The price question is already a fact by the time this is called: the block was
// built, which only happens when the turn was classified as a price ask.

import type { EgyptGrounding } from "./egypt_grounding.ts";

export type PriceVerdict = { sentence: string | null; reason: "no_rows" | "stale" | "fresh" | "not_a_price" };

/** Today in the account's zone: a fact about the clock, not about the question. */
export function todayInCairo(now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** The sentence a price answer owes, or null when it owes nothing. */
export function priceVerdict(
  grounding: Pick<EgyptGrounding, "kind" | "rows"> | null | undefined,
  today: string,
): PriceVerdict {
  if (!grounding || grounding.kind !== "price") return { sentence: null, reason: "not_a_price" };
  const rows = (grounding.rows ?? []).filter((row) => row.url.trim().length > 0);
  if (rows.length === 0) {
    return { sentence: "مالقيتش سعر حي أقدر أنقله، فمش هقولك رقم.", reason: "no_rows" };
  }
  const newest = rows.map((row) => row.published).filter((date) => /^\d{4}-\d{2}-\d{2}$/u.test(date)).sort().at(-1) ?? "";
  if (newest && newest < today) {
    return { sentence: `أحدث سعر عندي بتاريخ ${newest}، مش النهاردة.`, reason: "stale" };
  }
  // A row with no date cannot be presented as today's either, and saying nothing would let the sentence
  // around it imply it. The one thing that may not happen is "today" over a row that does not say today.
  if (!newest) return { sentence: "السعر اللي عندي من غير تاريخ، فمش هقولك إنه سعر النهاردة.", reason: "stale" };
  return { sentence: null, reason: "fresh" };
}

/**
 * The answer with the verdict on it, once.
 *
 * Appended after her words and before any sources list, because a sentence she wrote about today cannot be
 * trusted to carry this and a sentence the code writes cannot be argued away. When the answer already says
 * the same thing in its own words, nothing is added: two sentences saying it is not today's is noise, and
 * the person reads noise as evasion.
 */
export function withPriceVerdict(content: string, verdict: PriceVerdict): { text: string; changed: boolean } {
  const sentence = verdict.sentence;
  if (!sentence) return { text: content, changed: false };
  if (verdict.reason === "no_rows" && /مش هقولك رقم|مالقيتش سعر/u.test(content)) return { text: content, changed: false };
  if (verdict.reason === "stale" && /مش النهاردة|من غير تاريخ/u.test(content)) return { text: content, changed: false };
  const trimmed = content.trimEnd();
  if (!trimmed) return { text: sentence, changed: true };
  const joiner = /[.!؟?]$/u.test(trimmed) ? " " : ". ";
  return { text: `${trimmed}${joiner}${sentence}`, changed: true };
}

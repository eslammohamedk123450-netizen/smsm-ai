// supabase/functions/ai-router/agent/row_quality.ts
//
// A row that converts a currency into itself is not evidence about that currency.
//
// The live dollar turn was handed an XE page titled "1 USD إلى USD" whose text read
// "1.00 USD = 1.00 USD", a converter comparing the dollar with the dollar. The draft copied its shape
// and produced "1 USD إلى EGP" with no rate in it. Dropping the row before the writer sees it is
// cheaper than catching the sentence it teaches, and it is true regardless of the question: a page
// that says one dollar is one dollar carries no rate for anything.

const UNIT = "(?:USD|EGP|EUR|GBP|SAR|AED|KWD|QAR|JOD|دولار|جنيه|يورو|ريال|درهم|دينار)";
const SEPARATOR = "(?:=|→|->|\\bto\\b|إلى|الى)";

/**
 * "USD to USD", "1.00 USD = 1.00 USD", "1 USD إلى USD": the same unit on both sides of a separator.
 * The second side may carry the amount being converted, which is how a converter page writes it.
 */
const SELF_CONVERSION = new RegExp(`(${UNIT})\\s*${SEPARATOR}\\s*[\\d.,]*\\s*\\1`, "iu");

/**
 * True when the row's own title or body compares a unit with itself.
 *
 * The backreference is what makes it exact: "USD to EGP" is a real rate and is kept, and only the
 * same unit on both sides is dropped.
 */
export function isSelfConversionRow(row: { title?: unknown; content?: unknown }): boolean {
  const text = `${typeof row.title === "string" ? row.title : ""} ${typeof row.content === "string" ? row.content : ""}`;
  return SELF_CONVERSION.test(text.normalize("NFKC"));
}

/** The rows worth keeping, and how many were dropped, so the count can be reported rather than guessed. */
export function dropSelfConversions<T extends { title?: unknown; content?: unknown }>(rows: T[]): { rows: T[]; dropped: number } {
  const kept = rows.filter((row) => !isSelfConversionRow(row));
  return { rows: kept, dropped: rows.length - kept.length };
}

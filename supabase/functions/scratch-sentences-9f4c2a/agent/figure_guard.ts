// supabase/functions/ai-router/agent/figure_guard.ts
//
// An answer to a figure question may not state a figure the evidence does not contain, and may not
// answer with the shape of a rate instead of a rate.
//
// The live dollar turn that named this: the search returned an XE page titled "1 USD إلى USD" whose
// text read "1.00 USD = 1.00 USD", the draft copied that shape and said "1 USD إلى EGP، لكن الصفحة لم
// تُظهر الرقم الفعلي", and the reviewer rejected it against rows that said 54.05. Every figure check
// the loop owns was blind to it: numbersIn drops anything under three digits, so the draft contained no
// figure at all by that measure, dateOfUsedRow returned null, and the date and not-today clauses both
// skipped the answer. The only thing between a made-up number and the person was a second model.
//
// This is the deterministic check, and it refuses rather than rewrites: a sentence the loop edited into
// shape is a sentence nobody wrote. It asks two questions. Does any figure in this answer appear in a
// row the search returned? And, if the answer carries no figure at all, does it at least not carry the
// shape of a conversion, which is not the same thing as an honest admission that the number could not
// be found?

const DATE = /\d{4}-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}/g;
const TIME = /\d{1,2}:\d{2}/g;
const NUMBER = /\d+(?:[.,]\d+)?/g;

const UNIT = "(?:USD|EGP|EUR|GBP|SAR|AED|KWD|QAR|JOD|دولار|جنيه|يورو|ريال|درهم|دينار)";
/** A currency within a few words of a short number makes that number a figure, not a count. */
const CURRENCY = new RegExp(UNIT, "iu");
const SEPARATOR = "(?:=|→|->|\\bto\\b|إلى|الى)";

/** A number, a unit, a separator, a unit: "1 USD إلى EGP". The shape of a rate with no rate in it. */
const RATE_SHAPE = new RegExp(`\\d[\\d.,]*\\s*${UNIT}\\s*${SEPARATOR}\\s*${UNIT}`, "iu");
/** The same pair written in ISO codes and no number at all: "USD to EGP". */
const ISO_PAIR = /\b(?:USD|EGP|EUR|GBP|SAR|AED|KWD|QAR|JOD)\b\s*(?:=|→|->|\bto\b|إلى|الى)\s*(?:USD|EGP|EUR|GBP|SAR|AED|KWD|QAR|JOD)\b/iu;

/**
 * True when the answer states a conversion instead of a figure.
 *
 * Both patterns need a separator between two units, so an honest sentence that names the pair without
 * asserting a rate - "التحويل من الدولار إلى الجنيه مش متاح عندي" - is not caught by either.
 */
export function statesRateShape(text: string): boolean {
  const clean = String(text ?? "").normalize("NFKC");
  return RATE_SHAPE.test(clean) || ISO_PAIR.test(clean);
}

/** The figures an answer asserts, with dates and clock times removed. A date is not a figure. */
export function figuresInAnswer(text: string): string[] {
  const stripped = String(text ?? "").replace(DATE, " ").replace(TIME, " ");
  const found = stripped.match(NUMBER) ?? [];
  return [...new Set(found.map((value) => value.replace(/,/g, "")))];
}

/** Digits that carry the value: leading zeros and the point are not significant. */
function significantDigits(token: string): number {
  return token.replace(/[^\d]/g, "").replace(/^0+/, "").length;
}

/** Trailing zeros are the same figure: 54.0500 in a table is 54.05 in a sentence. */
function normalise(token: string): string {
  return token.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

/**
 * Does this row state this figure?
 *
 * A figure of three digits or more is supported by the same value written with more precision, because
 * that is how a table and a sentence differ. A one- or two-digit figure is supported only when the row
 * states it the same way: "1.00 USD = 54.03 EGP" carries a 1.00 as the amount in a converter, and that
 * is not evidence for a rate of one. That distinction is the whole reason the guard exists.
 */
function rowSupports(token: string, rowText: string): boolean {
  const wanted = normalise(token);
  const wantedDigits = wanted.replace(/\D/g, "").length;
  // A figure the answer rounded is still that row's figure: 55.88 for a row that says 55.8791, or
  // 54 for a row that says 54.05. One percent covers rounding and nothing else, so a number that is
  // wrong by more than rounding is a number the rows do not support.
  const wantedValue = Number(wanted);
  for (const match of rowText.match(NUMBER) ?? []) {
    const candidateValue = Number(match.replace(/,/g, ""));
    if (Number.isFinite(wantedValue) && Number.isFinite(candidateValue) && candidateValue !== 0) {
      if (Math.abs(wantedValue - candidateValue) / Math.abs(candidateValue) <= 0.01) return true;
      // A rate quoted one way and answered the other is the same fact: a row that states 1 EGP =
      // 0.0185466 USD supports an answer of "1 USD is about 53.9 EGP". Only the reciprocal, within the
      // same one percent, and only when both figures carry three significant digits, so that a 4 can
      // never be "supported" by a row saying 0.25.
      if (wantedValue !== 0 && significantDigits(wanted) >= 3 && significantDigits(match.replace(/,/g, "")) >= 3) {
        const inverse = 1 / candidateValue;
        if (Math.abs(wantedValue - inverse) / Math.abs(inverse) <= 0.01) return true;
      }
    }
    const candidate = normalise(match.replace(/,/g, ""));
    if (candidate === wanted) {
      if (wantedDigits >= 3 || !match.replace(/,/g, "").includes(".")) return true;
      continue;
    }
    // A short figure can be the row's figure rounded: "حوالي 54 جنيه" against a row stating 54.0500.
    // Only a row figure precise enough to be that number supports it, so a 1 still matches nothing.
    if (
      wantedDigits < 3 && candidate.replace(/\D/g, "").length >= 3 &&
      candidate.split(".")[0] === wanted.split(".")[0]
    ) return true;
  }
  return false;
}

/**
 * The answer with the sentences that carry an unsupported figure taken out.
 *
 * The guard used to refuse the whole draft: one fabricated number beside two true sentences withheld
 * the turn, and the person read «ماقدرتش أتأكد» about a draft that was mostly right. That is the same
 * disease as the machinery filter replacing an answer for one bad word - the bad unit comes out and the
 * rest stays. Only when nothing survives is the withheld sentence the honest one.
 */
export function withoutUnsupportedFigures(answer: string, unsupported: readonly string[]): { text: string; removed: string[] } {
  const clean = String(answer ?? "");
  const tokens = unsupported.map((token) => String(token ?? "").trim()).filter(Boolean);
  if (tokens.length === 0) return { text: clean, removed: [] };
  // A figure is matched as a whole number: 54 must not match inside 5400, which is the difference
  // between removing the sentence that invented a rate and removing the sentence that states a total.
  const patterns = tokens.map((token) => new RegExp(`(?<![\\d.])${token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\d)`));
  const units = clean.includes("\n")
    ? clean.split("\n").map((line) => line.trim()).filter(Boolean)
    : clean.split(/(?<=[.!؟])\s+/u).map((sentence) => sentence.trim()).filter(Boolean);
  const kept: string[] = [];
  const removed: string[] = [];
  for (const unit of units) {
    if (patterns.some((pattern) => pattern.test(unit))) removed.push(unit);
    else kept.push(unit);
  }
  return { text: kept.join(clean.includes("\n") ? "\n" : " ").trim(), removed };
}

export type FigureGuardResult = {
  refused: boolean;
  /** Every figure the answer states, dates and clock times removed. */
  figures: string[];
  /** The ones a returned row supports. */
  supported: string[];
  /** The ones it does not. One of these is enough to refuse the answer. */
  unsupported: string[];
};

/**
 * Is this number a figure the answer is asserting, or just a count in its prose?
 *
 * "3 شهور" is prose; "54 جنيه" is a figure. The distinction is the currency beside it, because a
 * three-digit number or anything with a decimal point is a figure on its own.
 *
 * A bare four-digit year is the one exception, and it exists because this guard no longer asks what
 * kind of question the turn was. It runs whenever a search returned rows, so a news answer that says
 * "في 2026" would otherwise be refused for stating a figure no row carries. A year beside a currency
 * is a price, not a year, and is still checked.
 */
function isFigureToken(token: string, answer: string): boolean {
  const at = answer.indexOf(token);
  const window = at < 0 ? "" : answer.slice(Math.max(0, at - 12), at + token.length + 12);
  if (/^(?:19|20)\d{2}$/.test(token)) return CURRENCY.test(window);
  if (token.includes(".") || token.replace(/\D/g, "").length >= 3) return true;
  if (at < 0) return false;
  return CURRENCY.test(window);
}

/**
 * Refuse an answer whose figures come from nowhere, or whose only content is the shape of a rate.
 *
 * An answer that states no figure and asserts no conversion is not refused: "مقدرتش أأكد سعر الدولار"
 * is an honest answer and has no number to check. It runs whenever a search actually returned rows: a
 * figure that came from another tool (an invoice, a spreadsheet) is not this guard's business, and the
 * turn's own step list is what says whether a search ran. It used to ask whether the sentence looked
 * like a figure question, which was a word test, and the word test is what this change removes.
 */
export function figureGuard(
  answer: string,
  rows: Array<{ text: string }>,
): FigureGuardResult {
  const figures = figuresInAnswer(answer);
  const none = { refused: false, figures, supported: figures, unsupported: [] as string[] };
  // No row to check against means the figure did not come from this search: a total read from an
  // invoice, a balance from a spreadsheet. Refusing those would be the false refusal this guard must
  // never make, and a search that returned nothing is already a failure the loop reports as one.
  if (rows.length === 0) return none;
  const supported = figures.filter((token) => rows.some((row) => rowSupports(token, row.text)));
  // Every figure the answer asserts has to be one the rows support. One fabricated number beside two
  // true ones is not a partial success: it is the shape a person is most likely to trust and least
  // likely to check, and the live turn shipped "1 USD = 50.68" exactly that way.
  const unsupported = figures.filter((token) => !supported.includes(token) && isFigureToken(token, answer));
  // No figure at all is honest unless the answer carries the shape of a conversion instead.
  const refused = unsupported.length > 0 || (figures.length === 0 && statesRateShape(answer));
  return { refused, figures, supported, unsupported };
}

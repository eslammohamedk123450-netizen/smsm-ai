// supabase/functions/ai-router/agent/single_date.ts
//
// One date per figure, and it is the source's.
//
// The live run that named this: the answer said "حسب آخر تحديث 2026-12-09" and then "ما عنديش بيانات
// لغاية 10 ديسمبر" in the same breath. Both dates were true, and together they read like two
// different clocks: the figure's date and today's date, side by side, in one short answer.
//
// The instruction already tells the answer to name the source's date. This is the part that does not
// depend on the model: in a sentence that says the figure could not be confirmed, every date that is
// not the source's own is removed, and so is the connector that introduced it. The source's date is
// never touched, wherever it stands.

const AR_MONTHS: Record<string, number> = {
  "يناير": 1, "فبراير": 2, "مارس": 3, "أبريل": 4, "ابريل": 4, "مايو": 5, "يونيو": 6,
  "يوليو": 7, "أغسطس": 8, "اغسطس": 8, "سبتمبر": 9, "أكتوبر": 10, "اكتوبر": 10, "نوفمبر": 11, "ديسمبر": 12,
};

const EN_MONTHS: Record<string, number> = {
  january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4, may: 5, june: 6, jun: 6,
  july: 7, jul: 7, august: 8, aug: 8, september: 9, sep: 9, sept: 9, october: 10, oct: 10, november: 11, nov: 11, december: 12, dec: 12,
};

const DIGIT = "[0-9٠-٩]";
const AR_ALT = Object.keys(AR_MONTHS).join("|");
const EN_ALT = Object.keys(EN_MONTHS).join("|");

/** Every way a date reaches an answer: ISO, numeric, and a day with a month name in either language. */
const DATE_PATTERN = [
  // Lookarounds rather than \b: Arabic-Indic digits are not word characters, so \b never fires
  // next to them and "١٠ ديسمبر" would not read as a date at all.
  `(?<!${DIGIT})${DIGIT}{4}-${DIGIT}{1,2}-${DIGIT}{1,2}(?!${DIGIT})`,
  `(?<!${DIGIT})${DIGIT}{1,2}[/.\\-]${DIGIT}{1,2}[/.\\-]${DIGIT}{2,4}(?!${DIGIT})`,
  `(?<!${DIGIT})${DIGIT}{1,2}\\s*(?:${AR_ALT})(?:\\s*${DIGIT}{4})?`,
  `(?<![A-Za-z])(?:${EN_ALT})\\.?\\s*${DIGIT}{1,2}(?:,?\\s*${DIGIT}{4})?`,
  `(?<!${DIGIT})${DIGIT}{1,2}\\s+(?:${EN_ALT})(?:\\s+${DIGIT}{4})?`,
].join("|");

const DATE_RE = new RegExp(DATE_PATTERN, "giu");

/** "لغاية 10 ديسمبر" is one phrase: the connector goes with the date it introduced. */
const CONNECTOR_RE = new RegExp(
  `(?:\\s*(?:لغاية|لحد|حتى|إلى|الي|حتي|until|up\\s+to|till|through|as\\s+of)\\s*(?:${DATE_PATTERN}))`,
  "giu",
);

/** A sentence that says the figure could not be confirmed. */
const UNCONFIRMED = /(?:ما\s+(?:عنديش|عندي|لقيت|لقيتش|قدرت|قدرتش|أملك|املك|فيش)|مفيش|مالقيتش|مقدرتش|لا\s+أملك|لم\s+أجد|لا\s+توجد|لا\s+يوجد|could\s+not|couldn't|can't\s+confirm|cannot\s+confirm|not\s+able\s+to\s+confirm|no\s+(?:data|update|figure))/iu;

/** The noun that makes it a sentence about the figure, not a sentence about anything else. */
const FIGURE_NOUN = /(?:بيانات|تحديث|معلومات|رقم|سعر|نتيجة|data|update|information|figure|rate|price|score)/iu;

const normaliseDigits = (value: string): string => value.replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660));

type Day = { day: number; month: number; year: number | null };

/** The day a written date names, or null when the token is not one we can read. */
function readDay(token: string): Day | null {
  const text = normaliseDigits(token).trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (iso) return { year: Number(iso[1]), month: Number(iso[2]), day: Number(iso[3]) };
  const numeric = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$/.exec(text);
  if (numeric) {
    const year = Number(numeric[3].length === 2 ? `20${numeric[3]}` : numeric[3]);
    const first = Number(numeric[1]);
    const second = Number(numeric[2]);
    // 01/12/2026 could be 1 December or 12 January. Reading the day as the first number is the
    // common shape here, and `sameDay` accepts either reading, so an ambiguous date is never
    // removed when it could be the source's own.
    return { year, month: second, day: first };
  }
  const dayMonth = new RegExp(`^(\\d{1,2})\\s*(${AR_ALT}|${EN_ALT})\\.?(?:\\s*(\\d{4}))?$`, "iu").exec(text);
  if (dayMonth) {
    const name = dayMonth[2].toLowerCase();
    const month = AR_MONTHS[dayMonth[2]] ?? EN_MONTHS[name] ?? null;
    if (month) return { year: dayMonth[3] ? Number(dayMonth[3]) : null, month, day: Number(dayMonth[1]) };
  }
  const monthDay = new RegExp(`^(${EN_ALT})\\.?\\s*(\\d{1,2})(?:,?\\s*(\\d{4}))?$`, "iu").exec(text);
  if (monthDay) {
    const month = EN_MONTHS[monthDay[1].toLowerCase()] ?? null;
    if (month) return { year: monthDay[3] ? Number(monthDay[3]) : null, month, day: Number(monthDay[2]) };
  }
  return null;
}

/** True when this written date is the source's own date (YYYY-MM-DD). */
export function isSourceDate(token: string, sourceDate: string): boolean {
  const source = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(sourceDate.trim());
  if (!source) return false;
  const year = Number(source[1]);
  const month = Number(source[2]);
  const day = Number(source[3]);
  const read = readDay(token);
  if (!read) return false;
  if (read.year !== null && read.year !== year) return false;
  if (read.day === day && read.month === month) return true;
  // The other reading of a numeric date: 12/01/2026 as 12 January.
  const numeric = /^\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}$/.test(normaliseDigits(token).trim());
  return numeric && read.day === month && read.month === day;
}

/** Every date in the text that is not the source's, with its index. */
function otherDates(text: string, sourceDate: string): Array<{ token: string; index: number }> {
  const found: Array<{ token: string; index: number }> = [];
  for (const match of text.matchAll(DATE_RE)) {
    const token = match[0];
    if (isSourceDate(token, sourceDate)) continue;
    found.push({ token, index: match.index ?? 0 });
  }
  return found;
}

/**
 * Remove the second clock from an answer: the dates that are not the source's own, in the sentences
 * that say the figure could not be confirmed. Everything else, including the source's date, is left
 * exactly as written.
 */
export function dropSecondClock(answer: string, sourceDate: string): { text: string; changed: boolean } {
  if (!sourceDate) return { text: answer, changed: false };
  let changed = false;

  const cleanSentence = (sentence: string): string => {
    if (!UNCONFIRMED.test(sentence) || !FIGURE_NOUN.test(sentence)) return sentence;
    if (otherDates(sentence, sourceDate).length === 0) return sentence;
    let next = sentence.replace(CONNECTOR_RE, "");
    for (const { token } of otherDates(next, sourceDate)) {
      next = next.replace(token, "");
    }
    // A connector left standing in front of nothing goes too, and the spacing is put back.
    next = next
      .replace(/\s*(?:لغاية|لحد|حتى|إلى|الي|until|up\s+to|till|through|as\s+of)\s*([.!؟?,،]*)$/iu, "$1")
      .replace(/[ \t]{2,}/gu, " ")
      .replace(/\s+([.!؟?,،])/gu, "$1")
      .trim();
    changed = true;
    return next;
  };

  const lines = answer.split("\n").map((line) => {
    const parts = line.split(/(?<=[.!؟?])\s+/u);
    const cleaned = parts.map(cleanSentence).filter((part, index) => part.length > 0 || index < parts.length - 1);
    return cleaned.join(" ");
  });
  const text = lines
    .map((line) => line.replace(/^[\s.،,]+$/u, ""))
    .filter((line, index, all) => line.trim().length > 0 || (index > 0 && index < all.length - 1))
    .join("\n");
  return { text: text.trim().length > 0 ? text : answer, changed };
}

// ---------------------------------------------------------------------------
// The closing clause
// ---------------------------------------------------------------------------

/** An answer that already says the figure is not today's. */
const ALREADY_SAYS_NOT_TODAY =
  /(?:مش\s+(?:رقم|سعر|سعر\s+النهاردة)|معرفتش\s+(?:أ|ا)?أكد|مقدرتش\s+(?:أ|ا)?أكد|مالقيتش\s+رقم\s+النهاردة|مفيش\s+رقم\s+لحد\s+النهاردة|could\s+not\s+confirm\s+today|couldn't\s+confirm\s+today|not\s+today's\s+figure)/iu;

/** One short clause, in his dialect, and nothing more. */
export const NOT_TODAY_CLAUSE = "ومعرفتش أأكد رقم النهاردة.";

/** A line that is part of a sources list rather than the answer's own prose. */
const SOURCES_LINE = /^\s*(?:المصادر|Sources)\s*:?\s*$|^\s*\d+\.\s*\[/u;

/**
 * A figure from yesterday is not today's, and the sentence he reads has to say so. The instruction
 * asks for this, and an instruction is not a guarantee: the v167 answer led with the figure and its
 * date and stopped there, which reads as a current number with a date attached.
 *
 * One clause, appended to the end of the answer's own prose, before any sources list. An answer that
 * already says it is not today's is left alone, and an answer whose figure is today's gets nothing.
 */
export function ensureNotTodaysClause(answer: string, sourceDate: string, today: string): { text: string; changed: boolean } {
  if (!sourceDate || sourceDate >= today) return { text: answer, changed: false };
  if (ALREADY_SAYS_NOT_TODAY.test(answer)) return { text: answer, changed: false };
  const lines = answer.split("\n");
  let last = -1;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (lines[index].trim().length === 0 || SOURCES_LINE.test(lines[index])) continue;
    last = index;
    break;
  }
  if (last < 0) return { text: answer, changed: false };
  const line = lines[last].trimEnd();
  lines[last] = `${line}${/[.!؟?]$/u.test(line) ? " " : ". "}${NOT_TODAY_CLAUSE}`;
  return { text: lines.join("\n"), changed: true };
}

/**
 * The distinct dates an answer names, in the order they appear.
 *
 * The chat route has no evidence rows, so it cannot tell which of two dates is the source's own - and
 * removing either one would be deleting a true fact to answer a maybe. The parent's decision on 16 Dec
 * is that this route records the pair instead of touching the text: the row is
 * answer_gate:two_clocks_no_row, one per answer, and it says which dates the answer carried.
 */
export function distinctDates(answer: string): string[] {
  const seen = new Set<string>();
  const dates: string[] = [];
  for (const match of String(answer ?? "").matchAll(DATE_RE)) {
    const token = match[0].trim().replace(/\s+/gu, " ");
    // The same day written two ways is one clock: the key is the day it names, not the token.
    const day = readDay(token);
    const key = day ? `${day.year ?? ""}-${day.month}-${day.day}` : normaliseDigits(token).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    dates.push(token);
  }
  return dates;
}

/**
 * The dates in an answer that no source in this turn carries.
 *
 * A stored document read in the same turn is a source like any row: on 17 Dec an invoice summary named
 * the issue date (3 December) and the payment date (20 December), both taken from the file the turn had
 * just read, and the two-clocks row was written as if nothing stood behind them. The document is the
 * row. Only a date that appears in no source is worth a row, and the row names it.
 */
export function unsourcedDates(dates: readonly string[], sources: readonly string[]): string[] {
  const haystack = sources.join("\n");
  if (!haystack.trim()) return [...dates];
  // A date is sourced when its own text is in a source, or when every number in it is: «3 ديسمبر 2026»
  // and «3 ديسمبر» are the same date written with and without its year.
  return dates.filter((date) => {
    if (haystack.includes(date)) return false;
    const numbers = String(date).match(/\d{1,4}/g) ?? [];
    if (numbers.length === 0) return true;
    // A number matches only as a number: «20» inside «2026» is not the twentieth.
    return !numbers.every((number) => new RegExp(`(?:^|\\D)${number}(?:\\D|$)`).test(haystack));
  });
}

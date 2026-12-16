// supabase/functions/_shared/source_date_parse.ts
//
// One reader for the date a provider says a page was published.
//
// There were two, and they disagreed: `_shared/tavily.ts` took the first ten characters of anything that
// started like an ISO date and otherwise ran `new Date()` on arbitrary text, while the price block had its
// own reader. Two readers on the same provider shape means the same page carries two dates depending on
// which path reached it, and a date is a fact the answer is allowed to state.
//
// Three shapes are accepted, and nothing else:
//   - `YYYY-MM-DD`, if that calendar day exists;
//   - an ISO timestamp `YYYY-MM-DDTHH:MM[:SS][Z|±HH:MM]`, taking the day the publisher wrote;
//   - one RFC-822 timestamp with an offset, taking the day the publisher wrote.
//
// Everything else is null, and a null date means the line carries no date. The rule that made this file
// necessary: `new Date()` reads "2026" as 1 January, "Dec 2026" as 30 November, "16 Dec" as December 2001,
// and "March 15" as March 2001. A date it invents is worse than a date it drops, because the invented one
// looks like it came from the page.
//
// The day is never converted to UTC. A page that says 16 December is dated the 16th; converting 00:30 +0300
// back to UTC prints the 15th and makes the line disagree with the page it cites. The offset is read so the
// shape is a real timestamp, and nothing more.

const EN_MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

/** A calendar date that exists: 2026-02-31 and 2026-13-45 are not dates, they are shapes. */
export function isRealDay(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || month < 1 || month > 12 || day < 1) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day;
}

/** The day a provider stated as YYYY-MM-DD, or null. */
export function parsePublishedDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const day = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(trimmed);
  if (day) return isRealDay(Number(day[1]), Number(day[2]), Number(day[3])) ? trimmed : null;
  // ISO with a time: the provider's own shape, and the day is the day it wrote.
  const iso = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/u.exec(trimmed);
  if (iso) {
    if (!isRealDay(Number(iso[1]), Number(iso[2]), Number(iso[3]))) return null;
    if (Number(iso[4]) > 23 || Number(iso[5]) > 59 || (iso[6] !== undefined && Number(iso[6]) > 59)) return null;
    return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }
  const rfc = /^(?:[A-Za-z]{3},\s*)?(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?\s*(?:[+-](\d{2}):?(\d{2})|(?:GMT|UTC|Z))$/u.exec(trimmed);
  if (!rfc) return null;
  const month = EN_MONTHS[rfc[2].toLowerCase()];
  const dayOfMonth = Number(rfc[1]);
  const year = Number(rfc[3]);
  if (!month || !isRealDay(year, month, dayOfMonth)) return null;
  if (Number(rfc[4]) > 23 || Number(rfc[5]) > 59 || (rfc[6] !== undefined && Number(rfc[6]) > 59)) return null;
  if (rfc[7] !== undefined && (Number(rfc[7]) > 14 || Number(rfc[8]) > 59)) return null;
  return `${rfc[3]}-${String(month).padStart(2, "0")}-${String(dayOfMonth).padStart(2, "0")}`;
}

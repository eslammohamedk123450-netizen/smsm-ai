// supabase/functions/_shared/source_dates.ts
// Source-date reading for the agent's evidence digest.
//
// Dates are what make a "freshest source" instruction bite, so the digest ranks
// evidence rows by the date the page itself stated. A month-name date ("08
// ديسمبر 2026", "08 Dec 2026") or an ISO date cannot be misread; a bare
// "01/12/2026" can mean 1 December or 12 January, so it never outranks a clear
// date and the digest says out loud that it is numeric-only.

export type SourceDate = {
  date: string;
  clear: boolean;
  /**
   * Where the date came from, because the two are not the same fact.
   *
   * `index` is the search result's own `published_date` - the search engine's index date for the page,
   * which the page itself need not print. `page` is a date the page's own title or text states. Owner's
   * finding 19 Dec: a turn said «بتاريخ ٢٠٢٦-٠٩-٢٠» about a shop page that carries no date at all, so the
   * number it called the source's date was the index's. A date whose origin is unknown, presented as the
   * source's date, makes an unsourced claim look documented.
   */
  origin?: "index" | "page";
};

const AR_MONTHS: Record<string, string> = { "يناير": "01", "فبراير": "02", "مارس": "03", "أبريل": "04", "ابريل": "04", "مايو": "05", "يونيو": "06", "يوليو": "07", "أغسطس": "08", "اغسطس": "08", "سبتمبر": "09", "أكتوبر": "10", "اكتوبر": "10", "نوفمبر": "11", "ديسمبر": "12" };
const EN_MONTH_NUMBER: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };

/** Arabic-Indic and Extended Arabic-Indic digits as ASCII, so one pattern set reads them. */
export function normalizeDigits(value: string): string {
  return value.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (digit) => String(digit.charCodeAt(0) & 0xf));
}

/** Every source date in the text as YYYY-MM-DD, each tagged with whether the page stated it unambiguously. */
export function collectSourceDates(raw: string): SourceDate[] {
  const hay = normalizeDigits(raw);
  const found: SourceDate[] = [];
  for (const match of hay.matchAll(/(20\d{2})-(\d{2})-(\d{2})/g)) found.push({ date: `${match[1]}-${match[2]}-${match[3]}`, clear: true });
  for (const match of hay.matchAll(/(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})/g)) found.push({ date: `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`, clear: false });
  for (const match of hay.matchAll(/(\d{1,2})\s*(يناير|فبراير|مارس|أبريل|ابريل|مايو|يونيو|يوليو|أغسطس|اغسطس|سبتمبر|أكتوبر|اكتوبر|نوفمبر|ديسمبر)\s*(20\d{2})/g)) found.push({ date: `${match[3]}-${AR_MONTHS[match[2]]}-${match[1].padStart(2, "0")}`, clear: true });
  // Both orders a page may print: "08 Dec 2026" and "December 8, 2026".
  for (const match of hay.matchAll(/(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+(20\d{2})/gi)) found.push({ date: `${match[3]}-${EN_MONTH_NUMBER[match[2].toLowerCase().slice(0, 3)]}-${match[1].padStart(2, "0")}`, clear: true });
  for (const match of hay.matchAll(/(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}),?\s+(20\d{2})/gi)) found.push({ date: `${match[3]}-${EN_MONTH_NUMBER[match[1].toLowerCase().slice(0, 3)]}-${match[2].padStart(2, "0")}`, clear: true });
  return found;
}

/** One source date as YYYY-MM-DD, or "" when the text carries none. */
export function extractSourceDate(raw: string): string {
  return collectSourceDates(raw)[0]?.date ?? "";
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/**
 * Newest date any evidence row carried, or null when none did. A clear date
 * always wins over a bare numeric one; among dates of the same kind the newest
 * wins. Evidence entries are the tool results as the agent stored them.
 */
export function newestEvidenceDateFromEvidence(entries: Array<{ result: string }>): SourceDate | null {
  const clear: SourceDate[] = [];
  const ambiguous: SourceDate[] = [];
  for (const entry of entries) {
    let parsed: unknown = null;
    try { parsed = JSON.parse(entry.result); } catch { parsed = null; }
    const data = asRecord(asRecord(parsed)?.data);
    const results = Array.isArray(data?.results) ? data!.results as Array<Record<string, unknown>> : [];
    for (const item of results) {
      const published = typeof item.published_date === "string" && /^20\d{2}-\d{2}-\d{2}/.test(item.published_date) ? item.published_date.slice(0, 10) : "";
      if (published) clear.push({ date: published, clear: true, origin: "index" });
      for (const found of collectSourceDates(`${typeof item.title === "string" ? item.title : ""} ${typeof item.content === "string" ? item.content.slice(0, 800) : ""}`)) {
        (found.clear ? clear : ambiguous).push({ ...found, origin: "page" });
      }
    }
    const answer = typeof data?.answer === "string" ? data.answer : "";
    for (const found of collectSourceDates(answer)) (found.clear ? clear : ambiguous).push({ ...found, origin: "page" });
  }
  // A page's own date beats the index's on a tie: the page stating it is the stronger evidence of the
  // page's date, and the index date is the weaker one that must be labelled as what it is.
  const newestOf = (dates: SourceDate[]): SourceDate | null => dates.reduce<SourceDate | null>((best, found) => {
    if (!best) return found;
    if (found.date > best.date) return found;
    if (found.date === best.date && best.origin === "index" && found.origin === "page") return found;
    return best;
  }, null);
  const clearNewest = newestOf(clear);
  if (clearNewest) return clearNewest;
  const ambiguousNewest = newestOf(ambiguous);
  return ambiguousNewest ?? null;
}

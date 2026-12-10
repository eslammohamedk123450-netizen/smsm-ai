// supabase/functions/ai-router/agent/live_retry.ts
//
// A figure that changes hourly is not answered by yesterday's page, and not answered by any number
// the search happened to bring back either.
//
// The live run that named the first half: «سعر الدولار النهارده في مصر؟» searched, got a page dated
// 9 December, and the turn ended there with "I have no data up to 10 December". Nothing lied and
// nothing was made up, and the answer was still useless: one search that comes back without the
// figure is not the end of the search, it is the first attempt.
//
// The same run named the second half: the pile also held a today-dated video about GNSS processing,
// and a bank page quoting 54.01 / 54.11 with its own date in the text. The newest date in the pile
// was today's, so the turn believed it already had today's evidence, and the answer gave up with
// "البحث ما جابش أي رقم واضح" while the number sat in the first row. A row with no figure cannot date
// a figure question, and a figure from a page about something else is not the figure he asked for:
// a tomato price dated today must not close the search for the dollar rate.
//
// So the rule is deterministic and lives here rather than in a prompt: what counts is a figure in a
// row that names the subject, and its own date. Everything else is a reason to search again, up to
// the allowance below, and then to answer honestly with what is in hand.

import { dateOfUsedRow, daysBetween, numbersIn, type EvidenceRow, type SourceDate } from "../../_shared/freshness.ts";
import { collectSourceDates, newestEvidenceDateFromEvidence } from "../../_shared/source_dates.ts";
import { isLiveFactQuery, newsQueryFromMessage, searchQueryFromMessage } from "../../_shared/tavily.ts";
import { liveSourceDomains } from "./live_sources.ts";

/** How many more searches a live-fact turn gets before it may answer. */
export const LIVE_RETRY_LIMIT = 2;

/** A news request is a live fact whose rows carry no figure, so the figure filter must not apply. */
const NEWS = /(?:أخبار|اخبار|الأخبار|الاخبار|خبر|عاجل|\bnews\b|\bheadlines\b)/iu;

/**
 * True when the request asks for a number: a rate, a price, a score, a temperature, a version.
 * A news question is a live fact but not a figure question, and its rows are the answer whether or
 * not they contain a number.
 */
export function asksForFigure(request: string): boolean {
  return isLiveFactQuery(request) && !NEWS.test(request.normalize("NFKC"));
}

type EvidenceEntry = { result: string };

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

// ---------------------------------------------------------------------------
// Rows that carry a figure
// ---------------------------------------------------------------------------

type FigureRow = {
  title: string;
  url: string;
  text: string;
  published: string;
  clearDates: string[];
  ambiguousDates: string[];
};

function figureRows(entries: EvidenceEntry[]): FigureRow[] {
  const rows: FigureRow[] = [];
  for (const entry of entries) {
    let parsed: unknown = null;
    try { parsed = JSON.parse(entry.result); } catch { parsed = null; }
    const data = asRecord(asRecord(parsed)?.data);
    const results = Array.isArray(data?.results) ? data.results as Array<Record<string, unknown>> : [];
    for (const item of results) {
      const title = typeof item.title === "string" ? item.title : "";
      const content = typeof item.content === "string" ? item.content : "";
      const text = `${title} ${content.slice(0, 800)}`;
      // No number, no figure: this row cannot be the source of one, and cannot date the question.
      if (numbersIn(text).length === 0) continue;
      const published = typeof item.published_date === "string" && /^20\d{2}-\d{2}-\d{2}/.test(item.published_date)
        ? item.published_date.slice(0, 10)
        : "";
      const found = collectSourceDates(text);
      rows.push({
        title,
        url: typeof item.url === "string" ? item.url : "",
        text,
        published,
        clearDates: found.filter((date) => date.clear).map((date) => date.date),
        ambiguousDates: found.filter((date) => !date.clear).map((date) => date.date),
      });
    }
  }
  return rows;
}

function newestOf(dates: string[]): string | null {
  return dates.reduce<string | null>((best, date) => (!best || date > best ? date : best), null);
}

function rowCarries(row: FigureRow, date: string): boolean {
  return row.published === date || row.clearDates.includes(date) || row.ambiguousDates.includes(date);
}

/** The newest date among these rows, with the row that states it. Clear dates outrank ambiguous ones. */
function newestRowDate(rows: FigureRow[]): { date: SourceDate; row: FigureRow } | null {
  const clearNewest = newestOf(rows.flatMap((row) => [...(row.published ? [row.published] : []), ...row.clearDates]));
  if (clearNewest) {
    const row = rows.find((candidate) => rowCarries(candidate, clearNewest));
    if (row) return { date: { date: clearNewest, clear: true }, row };
  }
  const ambiguousNewest = newestOf(rows.flatMap((row) => row.ambiguousDates));
  if (!ambiguousNewest) return null;
  const row = rows.find((candidate) => rowCarries(candidate, ambiguousNewest));
  return row ? { date: { date: ambiguousNewest, clear: false }, row } : null;
}

/**
 * The newest date among the rows that actually carry a figure, whatever the row is about.
 *
 * This is the pile's figure date, not the answer's: it is what the freshness instruction reasons
 * about when nothing better is known. `newestSubjectFigure` is the one that decides whether the turn
 * has the figure he asked for.
 */
export function newestFigureDate(entries: EvidenceEntry[]): SourceDate | null {
  return newestRowDate(figureRows(entries))?.date ?? null;
}

// ---------------------------------------------------------------------------
// Rows that carry the figure he asked for
// ---------------------------------------------------------------------------

/**
 * Words that frame the question rather than name its subject. A page about tomato prices carries
 * "سعر" as readily as a page about the dollar, so "سعر" cannot be what makes a row about the dollar.
 */
const SUBJECT_NOISE = new Set([
  "سعر", "سعرها", "سعره", "اسعار", "بكام", "كام", "ايه", "النهارده", "النهاردة", "اليوم", "دلوقتي",
  "دلوقت", "حاليا", "عايز", "عاوز", "اعرف", "قولي", "قولى", "قيمة", "بقى", "في", "من", "عن", "على",
  "هو", "هي", "ولا", "بس", "لو", "هل", "امتى", "امته", "فين",
  "price", "prices", "rate", "rates", "cost", "today", "tonight", "now", "current", "currently",
  "latest", "what", "whats", "the", "and", "for", "of", "how", "much", "is", "are", "in", "at", "on",
  "me", "tell", "give", "please", "number", "value", "worth",
]);

/**
 * The words a row has to share with the request to be about the same thing. Only the currency names
 * are mapped across languages: a publisher that quotes the rate as "USD 54.03" is about the dollar
 * he asked for, and a filter that could not see that would throw the best row away and then say the
 * figure could not be confirmed. This is a small alias table, not a translation layer.
 */
const SUBJECT_ALIASES: Record<string, string[]> = {
  "دولار": ["دولار", "usd", "dollar"],
  "يورو": ["يورو", "eur", "euro"],
  "جنيه": ["جنيه", "egp"],
  "ريال": ["ريال", "sar"],
  "درهم": ["درهم", "aed"],
  "دينار": ["دينار", "dinar"],
  "مصر": ["مصر", "egypt"],
  "usd": ["usd", "دولار"],
  "eur": ["eur", "يورو"],
  "egp": ["egp", "جنيه"],
  "sar": ["sar", "ريال"],
  "aed": ["aed", "درهم"],
};

/** The subject of the request, as the words a row would have to share with it. */
export function subjectTerms(request: string): string[] {
  const base = newsQueryFromMessage(request).normalize("NFKC").toLowerCase();
  const terms: string[] = [];
  for (const raw of base.split(/[^\p{L}\p{N}]+/u)) {
    if (!raw) continue;
    const bare = raw.replace(/^(?:وال|بال|كال|فال|ال|لل)/u, "");
    const term = bare.length >= 3 ? bare : raw;
    if (term.length < 3) continue;
    if (SUBJECT_NOISE.has(term) || SUBJECT_NOISE.has(raw)) continue;
    if (!terms.includes(term)) terms.push(term);
  }
  return terms;
}

function namesSubject(text: string, terms: string[]): boolean {
  const haystack = text.normalize("NFKC").toLowerCase();
  return terms.some((term) => (SUBJECT_ALIASES[term] ?? [term]).some((variant) => haystack.includes(variant)));
}

export type LiveFigure = { date: SourceDate | null; title: string; url: string };

/**
 * The newest figure-bearing row whose own text names the request's subject, or null when no row does.
 *
 * Null is not "no figure anywhere": it is "no figure about this". The search is not over in that case,
 * and the answer may not quote another row's number as this one's.
 *
 * A named row with no date of its own still counts as the row: "1.00 USD = 54.03 EGP" with no date on
 * it is the figure he asked for, and the answer may quote it as long as it does not date it. Only the
 * date is null, and a null date is what makes the turn ask again.
 */
export function newestSubjectFigure(entries: EvidenceEntry[], request: string): LiveFigure | null {
  const terms = subjectTerms(request);
  const rows = figureRows(entries);
  const named = terms.length === 0 ? rows : rows.filter((row) => namesSubject(row.text, terms));
  if (named.length === 0) return null;
  const newest = newestRowDate(named);
  const row = newest?.row ?? named[0];
  return { date: newest?.date ?? null, title: row.title, url: row.url };
}

/**
 * The date that decides whether the turn has the figure he asked for: the subject figure's own date,
 * or null when nothing in the pile is a figure about the subject. Null is what makes the turn ask
 * again rather than answer on a number from somewhere else.
 */
export function liveFactFigureDate(entries: EvidenceEntry[], request: string): SourceDate | null {
  return newestSubjectFigure(entries, request)?.date ?? null;
}

/**
 * The date a live-fact turn reasons about: the subject figure's own date for a figure question, and
 * the ordinary newest date for everything else, news included.
 *
 * When no row names the subject at all, the date falls back to the pile's figure date. The turn is
 * about to search again and must not be told in the meantime that its sources are undated: the
 * instruction is about the wording of the answer, and the retry has its own, stricter signal.
 */
export function liveFactNewestEvidence(entries: EvidenceEntry[], request: string): SourceDate | null {
  if (!asksForFigure(request)) return newestEvidenceDateFromEvidence(entries);
  return newestSubjectFigure(entries, request)?.date ?? newestFigureDate(entries);
}

/**
 * The date that decides whether this answer may say "today".
 *
 * Not the newest page in the pile: the live turn shipped "سعر الدولار النهاردة" over a rate the
 * rows dated 31 October 2026, and the gate stayed quiet because some other page in the same pile was
 * dated today. A today-dated page about the subject is not a today-dated figure. The row the answer
 * actually used decides, and the pile's newest date is only the fallback for an answer whose figures
 * match no row at all.
 */
export function answerFreshnessDate(answer: string, datedRows: EvidenceRow[], pileNewest: SourceDate | null): SourceDate | null {
  return dateOfUsedRow(answer, datedRows) ?? pileNewest;
}

// ---------------------------------------------------------------------------
// The next search
// ---------------------------------------------------------------------------

export type LiveRetryPlan = {
  /** 1 or 2: which of the extra attempts this is. */
  attempt: number;
  query: string;
  news: boolean;
  timeRange: string;
  windowDays: number | null;
  /**
   * The publishers that own this figure, when the subject has them (agent/live_sources.ts). Null
   * leaves the search as wide as the provider makes it: no allowlist for a subject that has none.
   */
  domains: string[] | null;
};

export type LiveRetryInput = {
  /** What the person asked, verbatim. */
  request: string;
  /** Today in his timezone, YYYY-MM-DD. */
  today: string;
  /**
   * The date of the figure he asked for, from `liveFactFigureDate`: the subject row's own date, or
   * null when the search found no figure about the subject. Null is the retry's own signal.
   */
  newest: SourceDate | null;
  /** How many extra searches this turn has already spent. */
  attempts: number;
  /** Whether a search actually ran and left rows behind. No rows, nothing to re-ask. */
  searched: boolean;
  limit?: number;
};

/**
 * The next search to run, or null when the turn may answer.
 *
 * Null means one of four things, and they are all "stop": the request is not a live fact, no search
 * ran yet, a figure about the subject came back dated today, or the retries are spent. A subject
 * figure dated today ends the retries whatever else is in the pile: today's figure is the answer, and
 * asking again would only risk replacing it with an older page.
 */
export function liveFactRetry(input: LiveRetryInput): LiveRetryPlan | null {
  const limit = input.limit ?? LIVE_RETRY_LIMIT;
  if (!input.searched) return null;
  if (!isLiveFactQuery(input.request)) return null;
  if (input.attempts >= limit) return null;
  if (input.newest && daysBetween(input.newest.date, input.today) <= 0) return null;

  const attempt = input.attempts + 1;
  if (attempt === 1) {
    // The subject with today's date written into the query. A page that carries today's figure
    // usually carries today's date, and the date is what the index can match.
    const subject = searchQueryFromMessage(input.request).replace(/[\s؟?!.،]+$/u, "");
    return {
      attempt,
      query: `${subject} ${input.today}`,
      news: false,
      timeRange: "day",
      windowDays: null,
      // A rate, a score and a forecast are published by one publisher; the first attempt goes
      // straight there. The provider widens past the list on its own when the list returns nothing.
      domains: liveSourceDomains(input.request),
    };
  }
  // The day's news index, which is where a rate, a score or a price is published and dated the day
  // it changes, and where the provider drops a row it cannot date.
  // The day's news index, deliberately without the publisher list: a figure the publisher did not
  // put on a dated page is still worth today's reporting about it.
  return { attempt, query: newsQueryFromMessage(input.request), news: true, timeRange: "day", windowDays: 1, domains: null };
}

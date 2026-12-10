// supabase/functions/ai-router/agent/live_retry.ts
//
// A figure that changes hourly is not answered by yesterday's page.
//
// The live run that named this: «سعر الدولار النهارده في مصر؟» searched, got a page dated 9 December,
// and the turn ended there with "I have no data up to 10 December". Nothing lied and nothing was
// made up, and the answer was still useless: one search that comes back stale is not the end of the
// search, it is the first attempt.
//
// So before a live-fact turn may answer, it asks again, aimed at today, up to two more times. The
// rule is deterministic and lives here rather than in a prompt: a stale first page is a reason to
// search again, not a judgement the model gets to make about its own turn.

import { daysBetween, numbersIn, type SourceDate } from "../../_shared/freshness.ts";
import { collectSourceDates, newestEvidenceDateFromEvidence } from "../../_shared/source_dates.ts";
import { isLiveFactQuery, newsQueryFromMessage, searchQueryFromMessage } from "../../_shared/tavily.ts";
import { liveSourceDomains } from "./live_sources.ts";

/** How many more searches a stale live-fact turn gets before it may answer. */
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

/**
 * The newest date among the rows that actually carry a figure.
 *
 * The live run that named this: the dollar search returned a bank page quoting 54.01 / 54.11 dated
 * 2026-12-09, and also a YouTube video about GNSS processing dated 2026-12-10. The newest date in the
 * pile was today's, so the turn believed it already had today's evidence, the freshness instruction
 * told it to present the figure as today's, and the answer gave up with "البحث ما جابش أي رقم واضح"
 * while the number was sitting in the first row. A row with no figure cannot be the source of a
 * figure, so it does not get to date the turn.
 */
export function newestFigureDate(entries: EvidenceEntry[]): SourceDate | null {
  const clear: string[] = [];
  const ambiguous: string[] = [];
  for (const entry of entries) {
    let parsed: unknown = null;
    try { parsed = JSON.parse(entry.result); } catch { parsed = null; }
    const data = asRecord(asRecord(parsed)?.data);
    const results = Array.isArray(data?.results) ? data.results as Array<Record<string, unknown>> : [];
    for (const item of results) {
      const title = typeof item.title === "string" ? item.title : "";
      const content = typeof item.content === "string" ? item.content : "";
      const text = `${title} ${content.slice(0, 800)}`;
      if (numbersIn(text).length === 0) continue;
      const published = typeof item.published_date === "string" && /^20\d{2}-\d{2}-\d{2}/.test(item.published_date)
        ? item.published_date.slice(0, 10)
        : "";
      if (published) clear.push(published);
      for (const found of collectSourceDates(text)) (found.clear ? clear : ambiguous).push(found.date);
    }
  }
  const newestOf = (dates: string[]): string | null => dates.reduce<string | null>((best, date) => (!best || date > best ? date : best), null);
  const clearNewest = newestOf(clear);
  if (clearNewest) return { date: clearNewest, clear: true };
  const ambiguousNewest = newestOf(ambiguous);
  return ambiguousNewest ? { date: ambiguousNewest, clear: false } : null;
}

/**
 * The date a live-fact turn should reason about: the figure's own date for a figure question, and
 * the ordinary newest date for everything else, news included.
 */
export function liveFactNewestEvidence(entries: EvidenceEntry[], request: string): SourceDate | null {
  return asksForFigure(request) ? newestFigureDate(entries) : newestEvidenceDateFromEvidence(entries);
}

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
  /** The newest date the evidence states, or null when nothing dated came back. */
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
 * Null means one of three things, and they are all "stop": the request is not a live fact, no search
 * ran yet, the newest source is already today's, or the retries are spent. A source dated today ends
 * the retries whatever else is in the pile: today's figure is the answer, and asking again would
 * only risk replacing it with an older page.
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

/**
 * True when the turn has spent every extra search and the newest source is still not today's. This
 * is what tells the answer to lead with the figure it has and say plainly what it could not get,
 * instead of asking again or pretending the figure is current.
 */
export function liveFactExhausted(input: Omit<LiveRetryInput, "limit">): boolean {
  if (!input.searched) return false;
  if (!isLiveFactQuery(input.request)) return false;
  if (input.attempts < LIVE_RETRY_LIMIT) return false;
  if (!input.newest) return true;
  return daysBetween(input.newest.date, input.today) > 0;
}

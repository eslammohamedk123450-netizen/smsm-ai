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

import { daysBetween, type SourceDate } from "../../_shared/freshness.ts";
import { isLiveFactQuery, newsQueryFromMessage, searchQueryFromMessage } from "../../_shared/tavily.ts";
import { liveSourceDomains } from "./live_sources.ts";

/** How many more searches a stale live-fact turn gets before it may answer. */
export const LIVE_RETRY_LIMIT = 2;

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

// supabase/functions/ai-router/agent/live_sources.ts
//
// Where a live figure is published by one publisher rather than by the web at large.
//
// A currency rate, a score and a forecast are three subjects where a single site is the source of
// truth: the rate is the one the publisher quotes, the score is the one the league records, the
// forecast is the one the meteorologist issues. For those three, a search narrowed to the publisher
// is better than a search across the whole index, and it is narrower on purpose.
//
// Every domain below was fetched on 2026-12-10 and confirmed to publish that figure itself. A domain
// that had not answered is not listed: an allowlist entry that returns nothing starves the search,
// which is worse than not having the list. Two per subject at most, and only when the request names
// that subject. Everything else keeps the freshness controls in agent/live_retry.ts.

export type LiveSubject = "currency" | "sports" | "weather";

/**
 * Verified on 2026-12-10:
 *   xe.com          - "1.00 USD = 54.03397386 EGP, Mid-market rate at 22:37 UTC", with the pair table.
 *   cbe.org.eg      - "CBE Exchange Rates, Average Client Rate in EGP, December 07, 2026" with US
 *                     Dollar buy/sell. The official rate; its own date is what the answer states.
 *   yallakora.com   - Egyptian league fixtures with their kick-off times and results.
 *   flashscore.com  - live scores across leagues, "find all today's football scores".
 *   accuweather.com - Cairo: "Today's Weather Thu, Dec 10", current 1:27 AM, Hi/Lo.
 */
const LIVE_PUBLISHERS: Record<LiveSubject, string[]> = {
  currency: ["xe.com", "cbe.org.eg"],
  sports: ["yallakora.com", "flashscore.com"],
  weather: ["accuweather.com"],
};

/**
 * What makes a request a rate question. Bare "جنيه" is not in here on purpose: it is the currency of
 * half the prices he asks about, and a tomato price is not a rate question.
 */
const CURRENCY = /(?:دولار|يورو|ريال|درهم|دينار|سعر\s+الصرف|سعر\s+العملة|العملات|\busd\b|\begp\b|\beur\b|\bgbp\b|\bsar\b|\baed\b|exchange\s+rate|currency\s+(?:rate|price))/iu;

/** A score question, not an exam result: the football words have to be there. */
const SPORTS = /(?:مباراة|مباراه|ماتش|كورة|كوره|الدوري|دورى|كأس|كاس|هدف|أهداف|اهداف|ملعب|لاعب|\bmatch\b|\bscore\b|\bfootball\b|\bsoccer\b|\bleague\b|\bfixture)/iu;

const WEATHER = /(?:طقس|الجو\b|حرارة|حراره|درجة\s+الحرارة|مطر|أمطار|امطار|رياح|رطوبة|\bweather\b|\bforecast\b|\btemperature\b|\brain\b)/iu;

/** The subject a request asks about, when it is one of the three with a source of truth. */
export function liveSubjectOf(request: string): LiveSubject | null {
  const text = request.normalize("NFKC");
  if (CURRENCY.test(text)) return "currency";
  if (SPORTS.test(text)) return "sports";
  if (WEATHER.test(text)) return "weather";
  return null;
}

/**
 * The publishers to search for this request, or null when the subject has none. Null means the
 * search stays as wide as it was: no allowlist is ever applied to a request that did not name one of
 * the three subjects.
 */
export function liveSourceDomains(request: string): string[] | null {
  const subject = liveSubjectOf(request);
  if (!subject) return null;
  const domains = LIVE_PUBLISHERS[subject];
  return domains.length > 0 ? [...domains] : null;
}

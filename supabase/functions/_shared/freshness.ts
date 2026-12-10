// Freshness policy text for the agent's post-tool prompt.
//
// The digest carries dates, but a date in the evidence is not the same as a date
// in the sentence: a model given an 8-day-old rate happily calls it "the latest
// Central Bank update". This turns the evidence dates into an explicit rule for
// the answer, so the wording cannot imply today when the figure is older.

export type SourceDate = { date: string; clear: boolean };

const DAY_MS = 86_400_000;

export const daysBetween = (from: string, to: string): number => {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / DAY_MS);
};

// Read on a thin digest, a model covers for it by talking about the limits of its own knowledge and
// pointing the person at another source. To the person that reads as a refusal, so every freshness
// instruction forbids it: the sources in the tool results are what the answer reports.
const NO_CUTOFF_OR_ELSEWHERE =
  " Never state a knowledge cutoff or the limits of your own knowledge, and never tell the person to look elsewhere for what these sources already give: report what they say.";

export const buildFreshnessInstruction = (
  newest: SourceDate | null,
  today: string,
  options: { liveRetryExhausted?: boolean } = {},
): string => {
  if (!newest) {
    return `Today is ${today}. No source in the tool results states a date. Do not present any figure as today's or as the latest; say that the sources did not state a date.${NO_CUTOFF_OR_ELSEWHERE}`;
  }
  const age = daysBetween(newest.date, today);
  if (age <= 0) {
    return `Today is ${today}. The newest source is dated today, so state the figure as today's. Do not add an as-of caveat the evidence does not need.${NO_CUTOFF_OR_ELSEWHERE}`;
  }
  const ambiguity = newest.clear ? "" : " (that date was written numerically, so it could read as month/day)";
  const dayWord = age === 1 ? "day" : "days";
  if (options.liveRetryExhausted) {
    // He asked for a figure that changes hourly and every attempt came back older than today. The
    // answer still has to be worth reading: the number he wants is the first thing in it, its date
    // second, and what could not be got third, in one paragraph. Leading with the caveat, or listing
    // the attempts, is what made the live answer useless while staying honest.
    return `Today is ${today}. The figure in the tool results is dated ${newest.date}${ambiguity}, ${age} ${dayWord} before today, and no search could establish today's. Answer in one short paragraph in his dialect, in this order: the newest figure you have first, then its date in the same sentence, then one short sentence saying today's figure could not be confirmed. One date per figure, and it is the source's own: do not write today's date anywhere in the answer. Do not open with the caveat, do not describe the searches you ran, do not describe the figure as today's or as the latest, and do not add any other caveat.${NO_CUTOFF_OR_ELSEWHERE}`;
  }
  return `Today is ${today}. The newest source in the tool results is dated ${newest.date}${ambiguity}, ${age} ${dayWord} before today. Name that date inside your own sentence, in the language of the answer, for example "بحسب بيانات البنك المركزي بتاريخ ${newest.date}". Do not describe the figure as today's, as the latest update, or as current. If the user asked for today's figure and the sources cannot establish it, say plainly that you could not confirm today's figure and give the dated figure you found.${NO_CUTOFF_OR_ELSEWHERE}`;
};

// ---------------------------------------------------------------------------
// Search coverage
// ---------------------------------------------------------------------------

// Providers answer "I found nothing about this" inside a normal 200 response.
// That is an empty search, not evidence, and must not reach the planner as if
// it were a source.
const NO_COVERAGE = /(?:do not contain|does not contain|do not provide|does not provide|no information (?:about|on|regarding)|not mentioned in the (?:provided )?sources|sources do not cover|لا تتضمن|لا تحتوي|لا يحتوي|لا تقدم|لا تذكر|لا يوجد (?:أي )?معلومات|المصادر المقدمة لا)/iu;

export const searchAnswerCoversNothing = (answer: string | null | undefined): boolean =>
  typeof answer === "string" && answer.trim().length > 0 && NO_COVERAGE.test(answer);

// ---------------------------------------------------------------------------
// Which row the answer actually used
// ---------------------------------------------------------------------------

export type EvidenceRow = { text: string; date: string; clear: boolean };

/** Numbers long enough to be a figure rather than a date fragment or a list index. */
export const numbersIn = (text: string): string[] => {
  const found = text.replace(/[,٬]/g, "").match(/\d+(?:\.\d+)?/g) ?? [];
  return [...new Set(found.filter((value) => {
    if (value.replace(".", "").length < 3) return false;
    // A bare year is a date part, not a figure the answer quoted.
    if (/^(?:19|20)\d{2}$/.test(value)) return false;
    return true;
  }))];
};

/**
 * The date of the evidence row whose figures appear in the answer. Taking the
 * newest date in the whole pile is what printed today's date next to an
 * eight-day-old rate. When no row shares a figure with the answer, there is no
 * honest date to state, so nothing is returned.
 */
export const dateOfUsedRow = (content: string, rows: EvidenceRow[]): SourceDate | null => {
  const wanted = numbersIn(content);
  if (wanted.length === 0) return null;
  const matching = rows.filter((row) => wanted.some((value) => row.text.includes(value)));
  if (matching.length === 0) return null;
  const best = matching.reduce<EvidenceRow | null>((acc, row) => (!acc || row.date > acc.date ? row : acc), null);
  return best ? { date: best.date, clear: best.clear } : null;
};

// ---------------------------------------------------------------------------
// Wording that claims the figure is current
// ---------------------------------------------------------------------------

const FRESH_CLAIM = /(?:\btoday\b|\btonight\b|\bcurrent(?:ly)?\b|\blatest\b|النهاردة|النهارده|اليوم|دلوقتي|الآن|الان|حاليًا|حاليا|آخر تحديث|اخر تحديث|أحدث|احدث)/iu;

export const claimsFreshWording = (content: string): boolean => FRESH_CLAIM.test(content);

/** Drop the sentences that claim today, so the dated clause stands alone. */
export const stripFreshWordingSentences = (content: string): string => {
  const sentences = content.split(/(?<=[.!?؟])\s+|\n+/).filter((part) => part.trim().length > 0);
  const kept = sentences.filter((sentence) => !FRESH_CLAIM.test(sentence));
  return kept.join(" ").trim();
};

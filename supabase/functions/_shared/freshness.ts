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

export const buildFreshnessInstruction = (newest: SourceDate | null, today: string): string => {
  if (!newest) {
    return `Today is ${today}. No source in the tool results states a date. Do not present any figure as today's or as the latest; say that the sources did not state a date.`;
  }
  const age = daysBetween(newest.date, today);
  if (age <= 0) {
    return `Today is ${today}. The newest source is dated today, so state the figure as today's. Do not add an as-of caveat the evidence does not need.`;
  }
  const ambiguity = newest.clear ? "" : " (that date was written numerically, so it could read as month/day)";
  const dayWord = age === 1 ? "day" : "days";
  return `Today is ${today}. The newest source in the tool results is dated ${newest.date}${ambiguity}, ${age} ${dayWord} before today. Name that date inside your own sentence, in the language of the answer, for example "بحسب بيانات البنك المركزي بتاريخ ${newest.date}". Do not describe the figure as today's, as the latest update, or as current. If the user asked for today's figure and the sources cannot establish it, say plainly that you could not confirm today's figure and give the dated figure you found.`;
};

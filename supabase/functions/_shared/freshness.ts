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

/**
 * The row the figure has to come from: the one row in the pile whose own text names the subject and
 * carries a number. A pile holds numbers about other things too, and the answer quoting one of those
 * as this figure is the failure a person catches. Naming the row is the cheap half of that guard;
 * the date clause at the end of the turn is the other half.
 */
const FIGURE_SOURCE_LINE = (row: { title: string; url: string }): string => {
  const title = row.title.trim().slice(0, 90);
  const where = row.url ? ` (${row.url})` : "";
  return title
    ? ` The figure you state must be the one in this row: "${title}"${where}. Do not state a figure from any other row in the results.`
    : ` The figure you state must be the one in this row${where}. Do not state a figure from any other row in the results.`;
};

/**
 * No row in the results is about what he asked, and the answer may still carry a number.
 *
 * The two ways to be wrong here are a number from a page about something else stated as his figure,
 * and an empty "could not confirm" when a real row was sitting in the results under a word the match
 * did not know. So the answer keeps the number and pays for it in the same breath: the page it came
 * from, and the plain statement that nothing in the results was clearly about the question. He can
 * judge that in two seconds, which neither silence nor a bare figure lets him do.
 */
const UNNAMED_SUBJECT_LINE =
  " Nothing in the results is clearly about what he asked. If you state a figure anyway, name the page it came from in the same sentence and say plainly that no result was clearly about the question. Never present that figure as confirmed for what he asked.";

export const buildFreshnessInstruction = (
  newest: SourceDate | null,
  today: string,
  options: { figureSource?: { title: string; url: string }; subjectUnnamed?: boolean } = {},
): string => {
  const figureSource = options.figureSource ? FIGURE_SOURCE_LINE(options.figureSource) : "";
  const unnamed = options.subjectUnnamed ? UNNAMED_SUBJECT_LINE : "";
  if (!newest) {
    return `Today is ${today}. No source in the tool results states a date. Do not present any figure as today's or as the latest; say that the sources did not state a date.${figureSource}${unnamed}${NO_CUTOFF_OR_ELSEWHERE}`;
  }
  const age = daysBetween(newest.date, today);
  if (age <= 0) {
    // With no row about the subject, "state the figure as today's" would contradict the caveat that
    // follows it: the pile's newest date is today's, but the figure he asked for was not found, so
    // the instruction states the date and leaves the claim to the caveat.
    const todayRule = unnamed
      ? `Today is ${today}. The newest source in the tool results is dated today.`
      : `Today is ${today}. The newest source is dated today, so state the figure as today's. Do not add an as-of caveat the evidence does not need.`;
    return `${todayRule}${figureSource}${unnamed}${NO_CUTOFF_OR_ELSEWHERE}`;
  }
  const ambiguity = newest.clear ? "" : " (that date was written numerically, so it could read as month/day)";
  const dayWord = age === 1 ? "day" : "days";
  return `Today is ${today}. The newest source in the tool results is dated ${newest.date}${ambiguity}, ${age} ${dayWord} before today. Name that date inside your own sentence, in the language of the answer, for example "بحسب بيانات البنك المركزي بتاريخ ${newest.date}". Do not describe the figure as today's, as the latest update, or as current. If the user asked for today's figure and the sources cannot establish it, say plainly that you could not confirm today's figure and give the dated figure you found.${figureSource}${unnamed}${NO_CUTOFF_OR_ELSEWHERE}`;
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

/** Sentence boundaries, the split every cut below uses. */
const SENTENCE_BREAK = /(?<=[.!?؟])\s+|\n+/u;

/**
 * The opening connective goes when the opening sentence is the one that was removed.
 *
 * Measured: «النهاردة الأحد. والسعر 52.49.» came out as «والسعر 52.49. أحدث سعر عندي...». Nothing was cut
 * mid-sentence, but the reply opened with a «و» whose partner is gone, and a person reads that as a message
 * that arrived truncated. The waw is a prefix, so it goes with the sentence that went.
 *
 * Only the shapes that are unambiguously a connective are touched: «و» before the definite article, a waw
 * standing on its own, and «ثم». A waw that is part of the word itself («واضح», «وقت») stays, because
 * clipping a word to repair a sentence is the worse defect.
 */
// «ف» joins the same way «و» does, and the letter is dropped only when «ال» is followed by a letter -
// i.e. when it really is the definite article attached to a word. Measured by the review, 16 Dec: the
// looser form turned «فال حسن إن السعر غالي.» into «ال حسن إن السعر غالي.», cutting the «ف» out of the
// word «فال». «فالسعر» -> «السعر», «فالحقيقة» -> «الحقيقة», and «فال حسن» and «واحد» keep their letters.
const ORPHANED_CONNECTIVE = /^(?:[وف](?=ال[^\s])|و\s+|ثمّ?\s+)/u;

export const dropOrphanedOpening = (before: string, after: string): string => {
  if (before === after) return after;
  const firstBefore = before.split(SENTENCE_BREAK)[0]?.trim() ?? "";
  const firstAfter = after.split(SENTENCE_BREAK)[0]?.trim() ?? "";
  if (!firstAfter || firstBefore === firstAfter) return after;
  return after.replace(ORPHANED_CONNECTIVE, "").trimStart();
};

/**
 * The same sentence with its "today" turned into the date its source carries.
 *
 * Owner's rule, 21 Dec: a price figure a day or two old is served with its date, not cut. Measured on
 * v645 (`51df709b`): the reviewer approved a draft that carried the price, `price_figure_link` kept the
 * sentence, and the freshness cut took the whole sentence - figure, link and all - leaving the note
 * that says a number is not confirmed standing over a reply that no longer had one. A warning about a
 * number that is gone is worse than the number with its date.
 *
 * Arabic has no word boundaries, so the token is fenced by letters on both sides: «اليوم» inside
 * «اليومية» is a different word, and rewriting it would edit a sentence this rule has no business in.
 */
const ARABIC_LETTER = "\u0621-\u064A";
const FRESH_SPLIT = /((?<=[.!?؟])\s+|\n+)/u;
/**
 * Two classes, because replacing one breaks a sentence and replacing the other does not.
 *
 * Owner's ruling, 21 Dec: «النهاردة» and «دلوقتي» are adverbs - the date can stand where they stood.
 * «أحدث» and «آخر تحديث» are adjectives: «أحدث سعر» becomes «آخر سعر عندي، بتاريخ ٢٠ ديسمبر», a clause,
 * not a word swapped into the middle of a phrase.
 */
const FRESH_ADVERB = new RegExp(
  `(?<![${ARABIC_LETTER}])(?:today|tonight|now|currently|النهاردة|النهارده|اليوم|دلوقتي|الآن|الان|حاليًا|حاليا)(?![${ARABIC_LETTER}])`,
  "giu",
);
const FRESH_ADJECTIVE = new RegExp(
  `(?<![${ARABIC_LETTER}])(?:latest|current|آخر تحديث|اخر تحديث|أحدث|احدث)(?![${ARABIC_LETTER}])`,
  "giu",
);

/**
 * The date as a person reads it, in Arabic: «٢٠ ديسمبر», not «2026-12-20» inside an Arabic sentence.
 * Owner's instruction, 21 Dec. An ISO date in Arabic prose reads as a machine's field, not a sentence.
 */
const ARABIC_MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const arabicDigits = (value: string): string => String(value).replace(/[0-9]/gu, (digit) => "٠١٢٣٤٥٦٧٨٩"[Number(digit)]);
export const readableDate = (isoDate: string): string => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(String(isoDate ?? "").trim());
  if (!match) return String(isoDate ?? "").trim();
  const day = Number(match[3]);
  const month = ARABIC_MONTHS[Number(match[2]) - 1];
  if (!month || !(day >= 1 && day <= 31)) return String(isoDate ?? "").trim();
  return `${arabicDigits(String(day))} ${month}`;
};

/** Does the answer already name the source's day in the Arabic form this rule writes? */
export const namesSourceDateInArabic = (content: string, sourceDate: string): boolean => {
  const said = readableDate(sourceDate);
  if (!said) return false;
  return String(content ?? "").includes(said);
};

/** Does the sentence already name this day, in either form? A date said twice is the defect. */
const namesDay = (sentence: string, isoDate: string): boolean => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(String(isoDate ?? "").trim());
  if (sentence.includes(isoDate)) return true;
  if (!match) return false;
  const day = String(Number(match[3]));
  const month = ARABIC_MONTHS[Number(match[2]) - 1];
  if (!month) return false;
  return new RegExp(`(?:${day}|${arabicDigits(day)})\\s*${month}`, "u").test(sentence);
};

/**
 * Every date the model wrote comes out of the draft, and the source row's date goes in once.
 *
 * Owner's ruling, 21 Dec: the date has one source, the source row. Two writers produced the defects
 * the live reply carried - «بتاريخ ٢٠ ديسمبر ٢١ ديسمبر» (the model's date beside the inserted one),
 * «بتاريخ ٢٠٢٦-١٢-٢٠» (an ISO date inside Arabic prose) and a clause added to a reply that already
 * named the day. Converting after the fact leaves the shapes nobody thought of; one writer cannot
 * produce them. So this strips, it does not convert.
 */
const ISO_DATE = /بتاريخ\s*\d{4}-\d{2}-\d{2}|\d{4}-\d{2}-\d{2}/gu;
const ARABIC_DAY_MONTH = new RegExp(
  `بتاريخ\\s*(?:\\d{1,2}|[٠-٩]{1,2})\\s*(?:${ARABIC_MONTHS.join("|")})|(?:\\d{1,2}|[٠-٩]{1,2})\\s*(?:${ARABIC_MONTHS.join("|")})`,
  "gu",
);

export const stripModelDates = (content: string): string => {
  let out = String(content ?? "")
    .replace(ISO_DATE, "")
    .replace(ARABIC_DAY_MONTH, "")
    .replace(FRESH_ADVERB, "")
    .replace(FRESH_ADJECTIVE, "");
  // What the removals leave behind: a lone «بتاريخ», doubled spaces, a space before a full stop.
  out = out
    .replace(/بتاريخ\s*(?=[.،,!؟?]|$)/gu, "")
    .replace(/[ \t]{2,}/gu, " ")
    .replace(/\s+([.،,!؟?])/gu, "$1")
    .replace(/^[ \t]+/gmu, "");
  return out.replace(/\n{3,}/gu, "\n\n").trim();
};

/** The one sentence that carries the date, added once, at the end of the prose. */
export const dateClauseFor = (sourceDate: string, priceQuestion: boolean): string => {
  const said = readableDate(sourceDate);
  if (!said) return "";
  return priceQuestion ? `الرقم ده بتاريخ ${said}.` : `المعلومة دي بتاريخ ${said}.`;
};

export const dateFreshSentences = (content: string, sourceDate: string, priceQuestion = true): { text: string; changed: boolean } => {
  const said = readableDate(sourceDate);
  const stripped = stripModelDates(content);
  if (!said) return { text: stripped, changed: stripped !== String(content ?? "") };
  const clause = dateClauseFor(sourceDate, priceQuestion);
  if (!clause) return { text: stripped, changed: stripped !== String(content ?? "") };
  // Already dated, once: nothing to add. The check is on the stripped text, which has no model dates.
  if (namesDay(stripped, sourceDate)) return { text: stripped, changed: stripped !== String(content ?? "") };
  const trimmed = stripped.trimEnd();
  const text = trimmed.length === 0 ? clause : `${trimmed}${/[.!؟?]$/u.test(trimmed) ? " " : ". "}${clause}`;
  return { text, changed: true };
};

export type FreshnessClaimOutcome = {
  text: string;
  outcome: "dated" | "cut" | "kept_no_alternative" | "withheld_old" | "clean";
};

/**
 * What to do with a sentence that calls an old figure today's.
 *
 * Three cases, and the order between them is the owner's ruling of 21 Dec: a price figure one or two
 * days old is served with its date; a source a month old is withheld; the band between two days and a
 * month keeps the cut until he rules on it, and the row says which one happened.
 */
export function resolveFreshnessClaim(input: { content: string; sourceDate: string; ageDays: number; priceQuestion: boolean }): FreshnessClaimOutcome {
  const content = String(input.content ?? "");
  // One writer for the date: whatever the model wrote comes out first, whether or not the figure is
  // stale. The defects the live reply carried - an ISO date in Arabic prose, the same day twice, a
  // clause added to a reply that already had the day - are all shapes two writers produce.
  const base = stripModelDates(content);
  const stripped = base !== content;
  if (!(input.ageDays > 0)) {
    // Not stale, and the date rule still runs: one writer means the model's date never survives, and
    // the source's day is stated in its place. Measured on v649, request 474e3f1c: a reply opened
    // «النهاردة الإثنين 21 ديسمبر 2026» because the strip only ran when the figure was stale.
    const dated = dateFreshSentences(base, input.sourceDate, input.priceQuestion);
    if (dated.changed || stripped) return { text: dated.text, outcome: "dated" };
    return { text: base, outcome: "clean" };
  }
  if (input.priceQuestion && input.ageDays < 30) {
    const dated = dateFreshSentences(base, input.sourceDate, true);
    if (dated.changed || stripped) return { text: dated.text, outcome: "dated" };
    return { text: base, outcome: "clean" };
  }
  const said = readableDate(input.sourceDate);
  if (input.priceQuestion) {
    // A month or more: the number is not served at all, and the sentence says why with the date.
    return {
      text: said
        ? `آخر سعر عندي بتاريخ ${said}، ومش هقدمه على إنه سعر اللحظة دي.`
        : "آخر سعر عندي قديم، ومش هقدمه على إنه سعر اللحظة دي.",
      outcome: "withheld_old",
    };
  }
  const cut = stripFreshWordingSentences(base);
  if (cut && cut.trim().length > 0) return { text: cut, outcome: "cut" };
  return {
    text: said ? `آخر حاجة عندي بتاريخ ${said}، ومش هقدمها على إنها حصلت دلوقت.` : "آخر حاجة عندي قديمة.",
    outcome: "withheld_old",
  };
}

/** Drop the sentences that claim today, so the dated clause stands alone. */
export const stripFreshWordingSentences = (content: string): string => {
  const sentences = content.split(SENTENCE_BREAK).filter((part) => part.trim().length > 0);
  const kept = sentences.filter((sentence) => !FRESH_CLAIM.test(sentence));
  return dropOrphanedOpening(content.trim(), kept.join(" ").trim());
};

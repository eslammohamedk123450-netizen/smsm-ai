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
  // Arabic-Indic digits are the same figure: «٤١٧٢٩» is 41729. Without this the match returns null,
  // `dateOfUsedRow` finds no row, and the answer takes the newest date in the pile - a seven-day-old
  // price wearing today's date. Owner's ruling, 21 Dec, after the review found it.
  // «٫» is the Arabic decimal separator: «٥٠٫٨٥» is 50.85, and the dollar price is written exactly
  // that way. Normalising the digits alone left the separator behind, so the figure matched no row.
  const ascii = String(text ?? "")
    .replace(/[٠-٩]/gu, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/٫/gu, ".");
  const found = ascii.replace(/[,٬]/g, "").match(/\d+(?:\.\d+)?/g) ?? [];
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
  // Both sides read as numbers, not as text. Measured 21 Dec, T5 on v671: the reply carried «88,000
  // جنيه» and the row that number came from was written «88,000» too, so `row.text.includes("88000")`
  // never matched it - the other row matched alone, and its date was served as "the newest source".
  // A row that drops out of the match does not make the clause wrong by a day; it makes the clause name
  // a different row, which is a false statement about which source is newest.
  // The row's text is read the same way the reply's was: digits to ASCII, and the thousands separators
  // out. Substring matching stays, because a row that states the figure to more places than the reply
  // quotes («53.9434» against «53.94») is the same figure, and an equality test drops that row and names
  // a different one as the source. Measured 21 Dec on v671 (T5) and held by freshness.test.ts:56.
  const normalized = (text: string): string => String(text ?? "")
    .replace(/[٠-٩]/gu, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/٫/gu, ".")
    .replace(/[,٬]/g, "");
  const matching = rows.filter((row) => {
    const hay = normalized(row.text);
    return wanted.some((value) => hay.includes(value));
  });
  if (matching.length === 0) return null;
  const best = matching.reduce<EvidenceRow | null>((acc, row) => (!acc || row.date > acc.date ? row : acc), null);
  return best ? { date: best.date, clear: best.clear } : null;
};

// ---------------------------------------------------------------------------
// Wording that claims the figure is current
// ---------------------------------------------------------------------------

// «اليوم» is in the detection list and not in the substitution list, which is the owner's ruling of
// 21 Dec: a price forty days old written with «اليوم» must be withheld, and «اليوم السابع» must not be
// renamed. So it counts as a claim, and no rule ever replaces it.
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
// «اليوم» is not in this list on purpose: it is the day-word inside names and dates - «اليوم السابع»,
// «الإثنين ٢١ ديسمبر ٢٠٢٦» - and replacing it there renames a newspaper. Only the words that can only
// mean "now" are here.
// No /g on a regex that is used with `.test()`: `test` advances `lastIndex`, so the same reply got two
// different verdicts depending on what ran before it in the same isolate - nondeterminism, which is
// worse than any shape defect because a stable test order hides it. Owner's ruling, 21 Dec.
const FRESH_ADVERB = new RegExp(
  `(?<![${ARABIC_LETTER}])(?:today|tonight|now|currently|النهاردة|النهارده|دلوقتي|الآن|الان|حاليًا|حاليا)(?![${ARABIC_LETTER}])`,
  "iu",
);
const FRESH_ADVERB_ALL = new RegExp(FRESH_ADVERB.source, "giu");
const FRESH_ADJECTIVE = new RegExp(
  `(?<![${ARABIC_LETTER}])(?:latest|current|آخر تحديث|اخر تحديث|أحدث|احدث)(?![${ARABIC_LETTER}])`,
  "iu",
);
const FRESH_ADJECTIVE_ALL = new RegExp(FRESH_ADJECTIVE.source, "giu");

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

/** Tidy the seams a substitution leaves: no «؟.», no doubled space, no space before a full stop. */
const tidy = (value: string): string => String(value ?? "")
  .replace(/([؟?!])\s*\./gu, "$1")
  .replace(/[ \t]{2,}/gu, " ")
  .replace(/\s+([.،,!؟?])/gu, "$1")
  .replace(/^[ \t]+/gmu, "");

/** Any date the sentence already carries, in either form. */
const hasAnyDate = (sentence: string): boolean =>
  /\d{4}-\d{2}-\d{2}/u.test(sentence) ||
  ARABIC_MONTHS.some((month) => sentence.includes(month));

export const dateFreshSentences = (content: string, sourceDate: string, priceQuestion = true): { text: string; changed: boolean } => {
  const date = String(sourceDate ?? "").trim();
  if (!date) return { text: content, changed: false };
  const said = readableDate(date);
  // The clause says what the question asked about: a price answer says «سعر», anything else «حاجة».
  const clause = priceQuestion ? `آخر سعر عندي بتاريخ ${said}` : `آخر حاجة عندي بتاريخ ${said}`;
  let dated = namesDay(String(content ?? ""), date);
  let changed = false;
  // Narrow by the owner's ruling of 21 Dec: only the sentence that carries a figure is touched. The
  // rest of the reply is prose, and a rule that edits prose it has no evidence about mangles it -
  // measured on the full reply: «حسب اليوم السابع» became «حسب بتاريخ ٢٠ ديسمبر السابع».
  const parts = String(content ?? "").split(FRESH_SPLIT).map((part) => {
    if (!FRESH_CLAIM.test(part) || numbersIn(part).length === 0) return part;
    if (namesDay(part, date)) return part;
    let next = part;
    const hadAdverb = FRESH_ADVERB.test(next);
    const hadAdjective = FRESH_ADJECTIVE.test(next);
    // A reply that already names the day does not need it again: the adverb goes and nothing replaces
    // it. A reply that names no day takes it where the adverb stood.
    // The date goes in once for the whole reply: a second sentence that claimed "now" loses the word
    // and keeps its figure, because the reply is already dated. Owner's ruling, 21 Dec - one date.
    // A sentence that already carries a date gets no second one: the word that claimed "now" goes and
    // the date it already has stays. Measured on the full reply: without this the sentence read
    // «بتاريخ ٢٠ ديسمبر الإثنين 21 ديسمبر 2026».
    const stamp = dated || hasAnyDate(part) ? "" : `بتاريخ ${said}`;
    if (hadAdverb) next = next.replace(FRESH_ADVERB_ALL, stamp);
    if (!dated && hadAdverb) dated = true;
    if (hadAdjective) next = next.replace(FRESH_ADJECTIVE_ALL, "").replace(/[ \t]{2,}/gu, " ");
    next = tidy(next);
    if (next !== part) changed = true;
    return next;
  });
  let text = parts.join("");
  // One clause for the whole reply, and only when it names no day at all.
  if (!dated && !hasAnyDate(text)) {
    const trimmed = text.trimEnd();
    text = trimmed.length === 0 ? `${clause}.` : `${trimmed}${/[.!؟?]$/u.test(trimmed) ? " " : ". "}${clause}.`;
    changed = true;
  }
  return { text: tidy(text), changed };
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
  if (!(input.ageDays > 0) || !claimsFreshWording(content)) return { text: content, outcome: "clean" };
  // Owner's ruling, 21 Dec: the band between two days and a month dates the sentence like the two-day
  // band does. A date with the number is a complete fact; the cut protects nobody, it just leaves the
  // person without a number. What withholds is a source a month old, or another market.
  if (input.priceQuestion && input.ageDays < 30) {
    const dated = dateFreshSentences(content, input.sourceDate, input.priceQuestion);
    // The test is on the words that can only mean "now": «اليوم» inside «اليوم السابع» is a name, and
    // refusing the dated reply over it cut the whole answer.
    const stillClaims = FRESH_ADVERB.test(dated.text) || FRESH_ADJECTIVE.test(dated.text);
    if (dated.changed && !stillClaims) return { text: dated.text, outcome: "dated" };
  }
  const stripped = stripFreshWordingSentences(content);
  if (stripped && stripped.trim().length > 0) return { text: stripped, outcome: "cut" };
  // Owner's ruling, 21 Dec: when the cut leaves nothing, the reply does not fall back to the original.
  // Falling back shipped a forty-day-old figure wearing «النهاردة», which is a wrong number written
  // correctly - worse than no number. What replaces it is a sentence that states the fact: the last
  // figure I have is from this date, and I will not present it as today's.
  const said = readableDate(input.sourceDate);
  if (!said) return { text: content, outcome: "kept_no_alternative" };
  return {
    text: input.priceQuestion
      // The sentence names the day and refuses to dress the figure as the moment's price. It avoids the
      // word «النهاردة» on purpose: the sentence would otherwise match the very detector it replaces,
      // and a later pass would cut it again. Measured by this file's own test.
      ? `آخر سعر عندي بتاريخ ${said}، ومش هقدمه على إنه سعر اللحظة دي.`
      : `آخر حاجة عندي بتاريخ ${said}، ومش هقدمها على إنها حصلت دلوقت.`,
    outcome: "withheld_old",
  };
}

/** Drop the sentences that claim today, so the dated clause stands alone. */
export const stripFreshWordingSentences = (content: string): string => {
  // The sentence goes, the thing between it and the next one stays. Joining with a space swallowed the
  // newlines, the bullets and the blank line between paragraphs: measured 21 Dec, a reply with a list
  // and two paragraphs came out as one block, which is not a badly formatted answer, it is an unreadable
  // one. Owner's rule: an edit inside a sentence never rebuilds the text around it.
  const parts = content.split(FRESH_SPLIT);
  const out: string[] = [];
  for (const part of parts) {
    if (part.length === 0) continue;
    if (/^\s+$/u.test(part)) { out.push(part); continue; }
    if (FRESH_CLAIM.test(part)) continue;
    out.push(part);
  }
  const text = out.join("").replace(/^\s+/u, "").replace(/[ \t]{2,}/gu, " ").trim();
  return dropOrphanedOpening(content.trim(), text);
};

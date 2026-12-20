// Whether the turn has room for the one repair step a reviewer's refusal is allowed to buy.
//
// Measured 20 Dec: three of twenty turns ended `review_retry_unrepairable` - the reviewer asked for a
// tool call or for a sentence to be removed, the path could do neither in place, and the person got a
// failure line over work that was one step away. The repair is one step, inside the turn's own clock,
// and it is spent once: this is the arithmetic that says whether it can be spent at all.
//
// Both numbers are hard, not advisory. A step started with less time than it needs is a deadline, and
// a deadline is a worse answer than the withhold it replaced. The corrections cap is the same one the
// loop already applies to what the planner reads: a fourth correction is a note nobody wrote for.

/** Below this the step cannot finish and record itself inside the turn. */
export const REVIEW_REPAIR_MIN_MS = 8000;
/** The planner reads at most three corrections; a repair note is the third. */
export const REVIEW_REPAIR_MAX_CORRECTIONS = 3;

export function reviewRepairIsWorthATry(input: { remainingMs: number; correctionsUsed: number }): boolean {
  if (!Number.isFinite(input.remainingMs) || input.remainingMs < REVIEW_REPAIR_MIN_MS) return false;
  if (!Number.isFinite(input.correctionsUsed) || input.correctionsUsed < 0) return false;
  return input.correctionsUsed < REVIEW_REPAIR_MAX_CORRECTIONS;
}

/**
 * Whether the answer the repair step produced may be served.
 *
 * A new answer is new content, and the guards judge content: the draft that came out of the first
 * planner pass was checked by `figure_guard`, by the evidence-denial check and by the leak check
 * before it could be served, so a second pass that skipped them would serve an invented figure the
 * first draft would have been stopped for. Measured 20 Dec by the reviewer on v623: the repair
 * replaced `content` after `figure_guard` had already run, and nothing re-read the new text.
 *
 * The leak check is not here because it runs again at serve time on whatever `content` holds by then;
 * these two do not, so they are asked here by the caller and answered as booleans.
 */
export function repairedAnswerMayBeServed(input: {
  answer: string;
  deniesHeldEvidence: boolean;
  figureRefused: boolean;
}): boolean {
  if (!String(input.answer ?? "").trim()) return false;
  if (input.deniesHeldEvidence) return false;
  if (input.figureRefused) return false;
  return true;
}

/**
 * Whether a rejection buys the one repair step.
 *
 * Two kinds of rejection reach the same branch and need opposite handling. One quotes the sentence it
 * refused: the problem is in that sentence, so it is removed or the reply is withheld, and rewriting is
 * the wrong tool. The other quotes nothing and asks for something concrete - "Provide a complete email
 * draft ... without requesting additional info" - and that is the same situation the retry branch
 * repairs. Measured 20 Dec: every refusal the day produced arrived as `rejected`, so a repair wired to
 * `retry` alone covered none of them.
 *
 * A reply the claim guard already emptied is not repairable here: there is nothing left to repair, and
 * the withhold says the true thing.
 */
export function rejectionBuysARepair(input: {
  feedback: string;
  quotesTheDraft: boolean;
  claimsEmptiedTheReply: boolean;
}): boolean {
  if (input.claimsEmptiedTheReply) return false;
  if (!String(input.feedback ?? "").trim()) return false;
  return !input.quotesTheDraft;
}

/** Whitespace, tatweel and the marks a quote comes wrapped in, so a quote can be compared. */
function normalizeQuote(text: string): string {
  return String(text ?? "")
    .replace(/\u0640/g, "")
    .replace(/[«»"'“”„‟]/g, "")
    // The same word spelled two ways is the same word: a model that writes «اتاكدت» for «اتأكدت» must
    // not have a sound repair withheld because the quote did not match byte for byte. This corrects the
    // text being compared, not the judgement being made.
    .replace(/[\u064B-\u0652\u0670]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ه(?=[\s.!?؟،,؛:]|$)/g, "ة")
    .replace(/\s+/g, " ")
    .trim();
}

function sentencesOf(text: string): string[] {
  return String(text ?? "")
    .split(/(?<=[.!?؟\n])\s+/u)
    .map((sentence) => normalizeQuote(sentence))
    .filter((sentence) => sentence.length >= 15);
}


/**
 * The thing an objection is about, when it is a thing with a name.
 *
 * A quote proves the checker read a sentence, not that it read the right one. On 20 Dec v629 the check
 * quoted a "replacement" sentence that still said «محتاج عنوان بريده» while the objection was about
 * asking for the landlord's email address - the objection again, wearing the repair's clothes. So when
 * the objection names one of these, a replacement sentence that names it too is not a replacement.
 */
const OBJECTED_THINGS: Array<{ objection: RegExp; inSentence: RegExp }> = [
  { objection: /e-?mail|بريد|ايميل|إيميل/iu, inSentence: /e-?mail|بريد|ايميل|إيميل/iu },
  { objection: /phone|number|هاتف|تليفون|رقم/iu, inSentence: /هاتف|تليفون|رقم|phone/iu },
  { objection: /password|passcode|كلمة السر|باسورد/iu, inSentence: /كلمة السر|باسورد|password/iu },
  { objection: /address|عنوان/iu, inSentence: /عنوان|address/iu },
];

/**
 * A sentence that asks the person to supply something.
 *
 * Not "a sentence that names the thing", and not "a sentence with need in it": «والمستلم لسه محتاج
 * عنوانه» names the address and says the recipient needs it, and it asks the person for nothing. What
 * the objection was about is the ask, so the marker is the ask directed at them - the -لي suffix, or
 * the English "me". Measured 20 Dec on v632, where that sentence was read as an ask by my own judgement
 * rather than by the check, which is the habit this file exists to avoid.
 */
const ASKS_THE_PERSON = /(?:ابعتلي|ابعت لي|اكتبلي|اكتب لي|قوللي|قول لي|اديني|هاتلي|عرفني|بلغني|محتاج منك|عايز منك|عاوز منك|ممكن تبعتلي|send me|give me|tell me|let me know|share with me)/iu;
/** A need said in the first person: «لأني محتاج عنوان بريده» asks the person, «المستلم محتاج عنوانه» does not. */
const FIRST_PERSON_NEED = /(?:أنا|انا|لأني|لاني|وانا|وأنا)\s+(?:محتاج|عايز|عاوز)|(?:محتاج|عايز|عاوز)\s+(?:منك)/iu;

function carriesTheObjectedThing(quotedObjection: string, sentence: string): boolean {
  // Naming the thing is not the objection: a draft may say «دي مسودة الإيميل» - the objection was to
  // asking the person for the address. So the sentence has to name it and ask for it.
  if (!ASKS_THE_PERSON.test(sentence) && !FIRST_PERSON_NEED.test(sentence)) return false;
  return OBJECTED_THINGS.some((thing) => thing.objection.test(quotedObjection) && thing.inSentence.test(sentence));
}

/**
 * A verdict about a repair has to come with the sentence that proves it, in both directions.
 *
 * Measured 20 Dec on v629: the check answered "covered" about a revised answer that still read
 * «محتاج عنوان بريده» - the exact thing the objection refused - and it was served. A reviewer model
 * leans towards yes when asked "is this addressed". So yes is not an answer here: "not covered" must
 * quote the sentence in the revised answer that still does the objected thing, and "covered" must
 * quote the sentence that replaced it - a sentence present in the revised answer and absent from the
 * draft. No quote, no answer, and the caller withholds.
 */
export function quoteProvesTheVerdict(input: {
  verdict: "covered" | "not_covered";
  feedback: string;
  answer: string;
  previousDraft: string;
  /** The objection itself, so the replacement can be checked against what it was asked to replace. */
  objection?: string;
}): boolean {
  const quoted = normalizeQuote(input.feedback);
  if (!quoted) return false;
  const answerSentences = sentencesOf(input.answer);
  const draft = normalizeQuote(input.previousDraft);
  const cited = answerSentences.filter((sentence) => quoted.includes(sentence));
  if (cited.length === 0) return false;
  if (input.verdict === "not_covered") return true;
  // "Covered" needs a sentence that is in the revised answer and was not in the draft: something
  // changed, and the change is what the reviewer is being asked to point at. A new sentence is not
  // enough on its own: on v629 the "replacement" the check pointed at still asked for the landlord's
  // email, so a replacement that carries the very thing the objection named is the objection again.
  const objection = normalizeQuote(input.objection ?? "");
  // The quote says which sentence the checker looked at; it does not say the answer is clean. Measured
  // 20 Dec on v631: the check quoted a sentence about not having the landlord's details, and the next
  // sentence in the same answer asked the person for his email. So the whole revised answer is asked
  // the question, not only the sentence the checker chose.
  const answerStillAsks = objection.length > 0 && answerSentences.some((sentence) => carriesTheObjectedThing(objection, sentence));
  if (answerStillAsks) return false;
  return cited.some((sentence) => !draft.includes(sentence));
}

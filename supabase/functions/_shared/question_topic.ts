// What a question is about, in one place, for every sentence chosen by the question.
//
// Measured 20 Dec: the same question got two verdicts from two paths. `withheldLineFitsQuestion` read
// «الاجتماع بكرة الساعة كام؟» as a plain question and `liveSourceAnswer` read it as a price question,
// so the same turn could get the price line from one guard and the neutral line from another. The
// cause was two copies of a word list; a second copy is how a rule and its exception drift apart.
//
// The rule, in the owner's words: a question about a time or a place is not a question about a number
// someone spends, whatever word it asks with; and a question whose answer is a number gets the sentence
// that says no number could be reached.

/** Words that ask for a number someone acts on. One list, used by every path that picks by topic. */
export const PRICE_QUESTION = /(بكام|بكم|(?<![\p{L}])كام(?![\p{L}])|سعر|أسعار|اسعار|السعر|ثمن|بقد إيه|جنيه|دولار)/u;

/**
 * A question about a time or a place, where «كام» asks which one and not how much.
 *
 * The patterns are narrow on purpose: «الساعة دي بكام؟» is a watch, not an hour, and it stays a price
 * question because «دي» sits between the two words.
 */
export const TIME_OR_PLACE_QUESTION = /(?:الساعة|ساعة)\s*(?:كام|كم)|(?:كام|كم)\s*(?:الساعة|ساعة)|امتى|إمتى|فين|محطة\s*(?:كام|كم)|(?:كام|كم)\s*محطة|(?:يوم|شهر|سنة|ساعات)\s*(?:كام|كم)|(?:ميعاد|موعد|تاريخ)/u;

export type QuestionTopic = "price" | "time_or_place" | "plain";

/** The topic of a question: time and place first, then price, then nothing in particular. */
export function questionTopic(question: string): QuestionTopic {
  const said = String(question ?? "");
  if (TIME_OR_PLACE_QUESTION.test(said)) return "time_or_place";
  if (PRICE_QUESTION.test(said)) return "price";
  return "plain";
}

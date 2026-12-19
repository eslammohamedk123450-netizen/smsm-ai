// supabase/functions/_shared/search_intent.ts
//
// Intent before search.
//
// "ابحث لي عن منافس ليا" names no competitor. A search for the literal word "منافس" returns
// dictionary pages and marketing listicles, and the answer then talks about competitors in general
// instead of his. A search only runs when the request names something to search for; when it does
// not, the loop asks one short question in his own dialect and offers what it knows, rather than
// waiting for him to produce a name he does not have.
//
// The rule is deterministic on purpose: a plan that searches for a bare generic word is a planning
// failure, not a judgement call the model gets to make about its own query.

import { searchQueryFromMessage } from "./tavily.ts";

/** Words that say what kind of answer he wants, and name nothing to look for. */
const GENERIC_SUBJECTS = new Set([
  "منافس", "منافسين", "منافسة", "منافسون", "المنافس", "المنافسين",
  "بديل", "بدائل", "البديل", "البدائل",
  "سعر", "أسعار", "اسعار", "السعر", "الأسعار", "الاسعار",
  "أفضل", "افضل", "الأفضل", "الافضل",
  "جديد", "جديدة", "احدث", "أحدث", "الأحدث",
  "شركة", "شركات", "الشركة", "الشركات",
  "معلومات", "تفاصيل", "حاجة", "حاجه", "شيء", "شئ", "أي", "اي",
  "competitor", "competitors", "alternative", "alternatives", "price", "prices",
  "best", "latest", "new", "company", "companies", "info", "information", "details",
]);

/** Pronouns and particles: they belong to the sentence, not to the query. */
const PARTICLES = new Set([
  "ليا", "لي", "ليّه", "عندي", "بتاعي", "بتاعتي", "الخاصة", "الخاص", "في", "ف", "عن", "على", "من", "إلى", "الى",
  "و", "أو", "او", "إيه", "ايه", "أيه", "هو", "هي", "the", "a", "an", "for", "me", "my", "about", "of", "in", "on",
  "to", "and", "or", "what", "is",
]);

/** A news request needs no entity: "أخبار النهاردة" is a question about the day, not a bare word. */
const NEWS_WORDS = new Set(["أخبار", "اخبار", "الأخبار", "الاخبار", "خبر", "news", "headlines"]);

const normalise = (word: string): string => word.replace(/[.,،؟?!:"'«»]/gu, "").trim().toLowerCase();

/** The words of a query that actually name something. */
function subjectTokens(query: string): string[] {
  return query
    .split(/\s+/u)
    .map(normalise)
    .filter((word) => word.length > 1 && !PARTICLES.has(word));
}

/**
 * True when the query names something to search for: at least one word that is neither a particle
 * nor a generic request word, or a news request (which is a question about the day).
 */
/**
 * The query a search should get, taken from the sentence the person typed.
 *
 * Measured 19 Dec: «الدولار بكام النهاردة» was sent as written, and the five rows that came back were
 * all titled «بكام النهاردة؟.. سعر الدولار اليوم ...» from March, April and November - the search
 * matched the question's own words as if they were the subject. Question words are not search words:
 * «بكام» asks for a price, «النهاردة» asks for now, «إيه» asks what. Taking them out leaves the
 * subject, and the two that carry meaning become the words a search index actually holds.
 *
 * This changes only the query. Whether the answer is allowed to be old is a different question, and
 * it is not answered here.
 */
export function normalizeSearchQuery(message: string): string {
  const raw = String(message ?? "").replace(/[؟?]/gu, " ");
  const asksPrice = /(بكام|بكم|\bكام\b|سعر|أسعار|اسعار)/u.test(raw);
  const wantsToday = /(النهاردة|اليوم|دلوقتي|دلوقت|حالياً|حاليا|\bnow\b|\btoday\b)/iu.test(raw);
  const subject = raw
    .replace(/(بكام|بكم|\bكام\b|سعر|أسعار|اسعار|السعر)/gu, " ")
    .replace(/(النهاردة|اليوم|دلوقتي|دلوقت|حالياً|حاليا)/gu, " ")
    .replace(/(إيه|ايه|أيه|عبارة عن|من فضلك|لو سمحت)/gu, " ")
    .replace(/\b(now|today|please|what|what's|is|the)\b/giu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  const parts = [asksPrice ? "سعر" : "", subject, wantsToday ? "اليوم" : ""].filter((part) => part.length > 0);
  const built = parts.join(" ").replace(/\s+/gu, " ").trim();
  // A sentence that was only question words keeps its original words: an empty query searches nothing.
  if (subject.length === 0) return raw.replace(/\s+/gu, " ").trim().slice(0, 200);
  return built.slice(0, 200);
}

export function isConcreteSearchQuery(query: string): boolean {
  const tokens = subjectTokens(query);
  if (tokens.length === 0) return false;
  if (tokens.some((token) => NEWS_WORDS.has(token))) return true;
  return tokens.some((token) => !GENERIC_SUBJECTS.has(token));
}

function questionFor(word: string, known: string[]): string {
  const choices = known.filter((name) => name.trim().length > 0).slice(0, 3);
  const offer = choices.length >= 2 ? ` ${choices.join("، ولا ")}؟` : "";
  switch (word) {
    case "منافس": case "منافسين": case "منافسة": case "المنافس": case "المنافسين": case "competitor": case "competitors":
      return `منافس في إيه بالظبط؟${offer || " قول لي المجال أو المنتج اللي عايز أعرف منافسينه."}`;
    case "بديل": case "بدائل": case "البديل": case "alternative": case "alternatives":
      return `بديل لإيه بالظبط؟${offer || " قول لي الحاجة اللي عايز لها بديل."}`;
    case "سعر": case "أسعار": case "اسعار": case "السعر": case "price": case "prices":
      return `سعر إيه بالظبط؟${offer || " قول لي الحاجة اللي عايز سعرها."}`;
    default:
      return `تقصد إيه بالظبط بـ"${word}"؟${offer || " قول لي بالتفصيل وأنا أدور."}`;
  }
}

/**
 * A question whose answer changes: a price, a place, a time, availability, a score, a version, news.
 * A tools-free answer to one of these is the model's memory presented as today's fact, so the loop
 * says it could not check instead of answering.
 */
const CHANGES = /(?:سعر|أسعار|اسعار|بكام|ثمن|مواعيد|ميعاد|مفتوح|مقفول|متاح|متوفر|أقرب|اقرب|مكان|عنوان|فين|نتيجة|ترتيب|نسخة|إصدار|اصدار|طقس|أخبار|اخبار|حجز|بورصة|سهم|سعر الصرف|\bprice|\bcost\b|\bwhere\b|\bnear(?:est)?\b|\bopen\b|\bavailable\b|\bscore\b|\bversion\b|\bweather\b|\bnews\b|\bhours\b|\baddress\b)/iu;

/** True when answering this from memory would be presenting an old fact as a current one. */
export function needsLiveCheck(request: string): boolean {
  return CHANGES.test(request.normalize("NFKC"));
}

export type SearchIntent =
  | { kind: "search" }
  | { kind: "ask"; question: string; word: string }
  | { kind: "none" };

/**
 * What a search request needs before it runs.
 *
 * `ask` means the request asked to search for something generic and named nothing: the caller must
 * ask the question and run no search.
 */
export function searchIntentGate(message: string, known: string[] = []): SearchIntent {
  const query = searchQueryFromMessage(message);
  if (isConcreteSearchQuery(query)) return { kind: "search" };
  const tokens = subjectTokens(query);
  const word = tokens[0] ?? normalise(query);
  if (!word) return { kind: "none" };
  if (!GENERIC_SUBJECTS.has(word)) return { kind: "search" };
  return { kind: "ask", word, question: questionFor(word, known) };
}

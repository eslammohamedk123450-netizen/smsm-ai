// supabase/functions/_shared/price_subject.ts
//
// How old a price may be before it stops being an answer.
//
// Measured on v607, 20 Dec: «الدولار بكام النهاردة» was answered «CIB ٥٢.٠٢/٥٢.١٢» with its source, dated
// 2026-09-30 - a dollar price eighty-one days old, printed next to the word «النهاردة». The number was
// right, the source was right, and the date is what made the sentence false. The ninety-day window did not
// catch it, because ninety days is a window for building materials, not for a currency.
//
// One window for every price makes the slowest subject the judge of the fastest. So the question is
// classified, and each class carries its own maximum age. Past that age the answer may still state the
// price - with its date, in place of any claim about today - or say it found no recent price. What it may
// not do is call it today's.
//
// `null` means the price is announced rather than traded: a butane cylinder's price is a decree, and so is
// a litre of 92 octane at 22.25 until 31 March 2027. It does not move between decrees, and a date on it is
// not a staleness signal.
//
// The match is by word, not by substring. The first draft matched «لبن» inside «البنزين», which put fuel in
// the daily class by accident - the exact class the parent had just moved it out of. The second draft matched
// by prefix, and «سكرتير» became sugar. Arabic writes its articles and prepositions onto the front of a word
// and its plurals onto the back, so a token is compared after one prefix is lifted and the plural shapes are
// named in the list rather than guessed: «اللبن» and «لبن» are one word, «البنزين» is not milk, and a
// secretary is not sugar.

export type PriceSubject = "currency" | "daily" | "materials" | "announced" | "unknown";

/**
 * Whether the age is a rule about the subject or a caution about not knowing it.
 *
 * The unknown window is not a fact about prices; it is the choice to be wrong in the direction that costs
 * less. A new price whose date is stated is a smaller error than an old price presented as today's, so an
 * unclassified question gets the narrowest window and says so. Recorded as `caution` so nobody later reads
 * it as a measured rule about the market.
 */
export type AgeBasis = "rule" | "caution";

type Rule = {
  subject: PriceSubject;
  /** Words matched against the question's tokens, after one article or preposition is lifted. A token matches
   *  when it is the word, so the plural shapes are listed here instead of being guessed at match time. */
  terms?: readonly string[];
  /** Phrase shapes that need a pattern rather than a word: «سعر الدولار» is a price, «مليون دولار» is not. */
  pattern?: RegExp;
  maxAgeDays: number | null;
  why: string;
};

/** The order matters: a question naming both a currency and a commodity is a currency question. */
const RULES: readonly Rule[] = [
  {
    subject: "currency",
    // A currency named with a price word, or the word for an exchange rate. «الدولار» alone can be an amount,
    // which is why the price words are part of the test rather than the currency name on its own.
    pattern: /(?:سعر|بكام|كام)\s*(?:صرف\s*)?(?:الدولار|اليورو|الجنيه\s*الاسترليني|الريال|الدرهم|الين|الفرنك)|سعر\s*الصرف|الدولار\s*بكام|اليورو\s*بكام/u,
    maxAgeDays: 2,
    why: "سعر صرف بيتحرك في اليوم",
  },
  {
    subject: "daily",
    terms: [
      "خضار", "خضروات", "خضرة", "طماطم", "بطاطس", "بصل", "فراخ", "لحمة", "لحوم", "لحم", "بيض",
      "سمك", "أسماك", "فاكهة", "فواكه", "أرز", "رز", "سكر", "زيت", "زيوت", "عيش", "خبز", "لبن", "ألبان",
    ],
    maxAgeDays: 7,
    why: "سلعة يومية بتتغير في الأسبوع",
  },
  {
    subject: "materials",
    terms: [
      "حديد", "أسمنت", "اسمنت", "رمل", "طوب", "خشب", "سيراميك", "بورسلين", "مواسير", "ماسورة",
      "دهانات", "دهان", "جبس", "زلط",
    ],
    maxAgeDays: 30,
    why: "مواد بناء بتقعد شهر",
  },
  {
    subject: "announced",
    // Fuel belongs here with the rest of the decree prices: 92 octane at 22.25 is decision 244/2026 and stands
    // until 31 March 2027, so a ten-day-old price is still the current price. A date on it does not hurt;
    // calling it stale would refuse a price that has not moved.
    terms: [
      "بنزين", "سولار", "كيروسين", "بوتاجاز", "أنبوبة", "انبوبة", "أنابيب", "غاز", "كهرباء",
      "تعريفة", "مياه", "اشتراك", "اشتراكات", "رسوم", "رسم", "تذكرة", "تذاكر", "مترو",
    ],
    maxAgeDays: null,
    why: "سعر معلن بقرار، مش بيتحرك بين قرارين",
  },
];

/**
 * Whether the question asks for a price at all. The sentence about a price's date may only be added to a
 * price question: a dated source on a news question is not a stale price, it is a source.
 */
const PRICE_WORDS = /سعر|أسعار|اسعار|بكام|تمن|كام\s+يوصل|بكامه/u;

export function asksForPrice(question: string | undefined): boolean {
  return PRICE_WORDS.test(String(question ?? ""));
}

/** The articles and prepositions Arabic writes onto the front of a word. One is lifted, never two. */
const PREFIX = /^(?:وال|بال|كال|فال|لل|ال|و|ف|ب|ك|ل)/u;

/** The words of a question, each with its prefix lifted, so «اللبن» and «لبن» are compared as one word. */
function tokensOf(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[^\u0621-\u064Aa-zA-Z0-9]+/u)) {
    if (!raw) continue;
    out.push(raw);
    const bare = raw.replace(PREFIX, "");
    if (bare && bare !== raw) out.push(bare);
  }
  return out;
}

/** The class of price the question asks about, and the age past which the answer may not call it today's. */
export function priceSubjectFor(question: string | undefined): {
  subject: PriceSubject;
  maxAgeDays: number | null;
  why: string;
  basis: AgeBasis;
} {
  const text = String(question ?? "");
  const tokens = tokensOf(text);
  for (const rule of RULES) {
    if (rule.pattern?.test(text)) {
      return { subject: rule.subject, maxAgeDays: rule.maxAgeDays, why: rule.why, basis: "rule" };
    }
    if (rule.terms?.some((term) => tokens.includes(term))) {
      return { subject: rule.subject, maxAgeDays: rule.maxAgeDays, why: rule.why, basis: "rule" };
    }
  }
  return {
    subject: "unknown",
    maxAgeDays: 3,
    why: "مش عارف نوع السعر، فبناخد الأضيق: التحفّظ في اتجاه واحد",
    basis: "caution",
  };
}

/**
 * Whether a row dated `date` is too old to be an answer to this question today.
 *
 * An announced price never expires, and a row with no date cannot be judged - it is not called old here,
 * because the answer already has to say it carries no date.
 */
export function isTooOld(date: string, today: string, maxAgeDays: number | null): boolean {
  if (maxAgeDays === null) return false;
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(date) || !/^\d{4}-\d{2}-\d{2}$/u.test(today)) return false;
  const age = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86_400_000);
  return age > maxAgeDays;
}

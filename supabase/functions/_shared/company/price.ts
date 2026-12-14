// One price, decided once, before any desk starts.
//
// On 14 Dec his campaign request asked for «سعر نهائي بعد خصم عشرة في المية». Each desk obeyed and
// wrote a single price - marketing 270, sales 450 - and the reviewer refused the order because the
// two desks disagreed. A brief per desk cannot fix that: two desks asked to price the same shirt pick
// two numbers until something gives them one number to share. So the price is settled once, from the
// brief, and handed to every desk as a fact. When the brief does not carry one, the manager asks him
// rather than inventing a number - an invented price is the thing the reviewer exists to catch.

/** The words that mean this brief is about a price at all. Same list the reviewer uses. */
const PRICE_ASK = ["سعر", "بكام", "تكلفه", "تكلفة", "ميزانيه", "ميزانية", "price", "cost", "budget", "quote"];

/** A price written in the brief itself: «350 جنيه», «350 ج.م», «350 EGP», «350 LE». */
// No \b after the currency: with the u flag a word boundary is ASCII-only, so it never matches
// after an Arabic letter - which is how the first version of this silently found nothing.
const STATED_PRICE = /(\d{2,6})\s*(?:جنيه|جنيهاً|جنيها|ج\.م|جم|egp|le)/iu;

function normalize(text: string): string {
  return text.toLowerCase().replace(/[إأآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه");
}

/** Is this brief about a price? */
export function asksForPrice(objective: string): boolean {
  const text = normalize(objective);
  return PRICE_ASK.some((word) => text.includes(normalize(word)));
}

/** The one price the brief states, or null when it states none. Never guesses. */
export function statedPrice(objective: string): number | null {
  const match = STATED_PRICE.exec(objective);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** The line every desk gets when the price is settled: a fact, not a number to recompute. */
export function agreedPriceLine(price: number): string {
  return `السعر النهائي المتفق عليه: ${price} جنيه. ده رقم ماهر وخلاص، استخدمه زي ما هو ومتحسبش سعر تاني ومتكتبش سعر قبله ولا بعده.`;
}

/** What the manager says when the brief does not carry a price it can settle on. One line, the
 * thing named, and the number asked for - not a paragraph about process. */
export function priceQuestion(_managerName: string, subject: string): string {
  const thing = subject.trim().replace(/\s+/g, " ").slice(0, 60);
  // No manager name inside the sentence: the day book already prefixes the line with it, and
  // «ماهر: ماهر واقف على…» is what that produced the first time this ran.
  return `واقف على ${thing}: السعر النهائي كام بالجنيه؟`;
}

/** The thing a brief is about, for the question to name: the words before the colon or comma. */
export function subjectOf(objective: string): string {
  const head = objective.split(/[:،.]/)[0] ?? objective;
  return head.replace(/^\s*(?:جهّزوا|جهزوا|اعملوا|اعمل|سوّوا)\s*/u, "").trim();
}

/**
 * How long a document should be, and whether what the model wrote fills that length.
 *
 * The complaint that started this: "I asked for a page, fine, but give it a lot of content, fill
 * the page". A request for one page came back as 102 words ending halfway down the sheet. The page
 * count is a length instruction, so it is read here and the writer is held to it.
 */

const ARABIC_DIGITS: Record<string, number> = { "٠": 0, "١": 1, "٢": 2, "٣": 3, "٤": 4, "٥": 5, "٦": 6, "٧": 7, "٨": 8, "٩": 9 };
const WORD_NUMBERS: Record<string, number> = {
  "صفحة": 1, "صفحه": 1, "صفحتين": 2, "صفحتان": 2, "صفحات": 3, "صفحه واحدة": 1,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};

function toLatinDigits(text: string): string {
  return text.replace(/[٠-٩]/gu, (d) => String(ARABIC_DIGITS[d] ?? d));
}

/**
 * The page count the person asked for, or null when they did not name one.
 * Reads "صفحة", "صفحتين", "٣ صفحات", "صفحه 1", "one page", "2-page", "pages: 3".
 */
export function requestedPages(text: string): number | null {
  const source = toLatinDigits(String(text ?? "")).toLowerCase();
  const explicit = source.match(/(\d+)\s*(?:-)?\s*(?:صفح|pages?|pg)/u) ?? source.match(/(?:صفح|pages?)\D{0,6}(\d+)/u);
  if (explicit) {
    const n = Number(explicit[1]);
    if (Number.isFinite(n) && n >= 1 && n <= 40) return n;
  }
  for (const [word, n] of Object.entries(WORD_NUMBERS)) {
    if (new RegExp(`(^|\\s)${word}(\\s|$|\\p{P})`, "u").test(source)) return n;
  }
  if (/صفحة واحدة|صفحه واحدة|one page|single page/u.test(source)) return 1;
  return null;
}

/** Words that fill a page at this document's type size, with room for headings and lists. */
export const WORDS_PER_PAGE = 400;

/** The word count a document of this length should reach, or null when no length was asked for. */
export function wordsTarget(pages: number | null): number | null {
  if (!pages) return null;
  return Math.round(pages * WORDS_PER_PAGE);
}

/** How far below the target counts as not filling the page (a little short is still full). */
const TOLERANCE = 0.9;

/** True when the text is too short for the length the person asked for. */
export function needsMoreText(text: string, pages: number | null): boolean {
  const target = wordsTarget(pages);
  if (!target) return false;
  return countWords(text) < target * TOLERANCE;
}

export function countWords(text: string): number {
  return String(text ?? "").split(/\s+/u).filter((word) => /\p{L}|\p{N}/u.test(word)).length;
}

/** What to tell the writer about length. Empty when no length was asked for. */
export function lengthInstruction(pages: number | null, arabic: boolean): string {
  const target = wordsTarget(pages);
  if (!target) return "";
  if (arabic) {
    return `الطول المطلوب: ${pages} صفحة، يعني حوالي ${target} كلمة من محتوى حقيقي. الصفحة لازم تتملي لآخرها: عناوين فرعية وفقرات وقوائم، من غير حشو ولا تكرار للكلام، ومن غير ما تخترع أرقام أو أسماء. صفحة نصها قليل ونصها فاضي تحت تعتبر ناقصة.`;
  }
  return `Length: ${pages} page(s), roughly ${target} words of real content. Fill the page to the bottom: subheadings, paragraphs and lists, no padding and no repetition, and never invent numbers or names. A page that stops halfway down is a short document, not a page.`;
}

/** The one expansion pass, when the draft did not fill the length that was asked for. */
export function expandInstruction(pages: number | null, currentWords: number, arabic: boolean): string {
  const target = wordsTarget(pages) ?? WORDS_PER_PAGE;
  if (arabic) {
    return `النص اللي كتبته ${currentWords} كلمة والمطلوب ${target} كلمة. وسّعه لنفس الموضوع بنفس اللغة: زوّد شرح وأمثلة وتفاصيل عملية وعناوين فرعية، من غير تكرار ومن غير اختراع أرقام أو أسماء. رجّع النص الكامل الموسّع بس، مش تعليق عليه.`;
  }
  return `That draft is ${currentWords} words and the request needs about ${target}. Expand it in the same language and on the same subject: more explanation, examples, practical detail and subheadings, without repetition and without inventing numbers or names. Reply with the full expanded text only.`;
}

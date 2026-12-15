// What is left is the one thing a message can carry without any reading: a link. And what the module
// does with it is no longer an answer. The deterministic link answer - fetch the page, return its
// text, or the page's own headline - left on 15 Dec with the two hints that selected it, because the
// question "does this turn act on the link?" is the door's now. A link in the message is a fact the
// page-claim guard reads after the turn: if the turn tried to read the page and the read failed, or if
// the answer quotes something the page does not carry, the answer is replaced whole. That guard is
// the protection against an invented headline, and it never needed the route.

const URL_PATTERN = /https?:\/\/[^\s<>"')\]]+/iu;
/** The first http(s) link in the message, or null. */
export function firstUrl(text: string): string | null {
  const match = URL_PATTERN.exec(String(text ?? ""));
  return match ? match[0].replace(/[.,;:!?]+$/u, "") : null;
}

/**
 * The link the person wants read, or null.
 *
 * Any http(s) link in the message counts, whatever the words around it. Trying to tell "read this"
 * from "here is a link, by the way" by keywords is how a real ask slipped through and got answered
 * from memory: "إيه الجديد عند OpenAI؟" plus the link matched no keyword at all. Reading a link that
 * did not need reading costs one fetch; not reading one that did costs a fabricated answer.
 */
export function wantsLinkRead(text: string): string | null {
  return firstUrl(text);
}

/**
 * A verb that asks for the page itself: summarise it, read it, tell me what is in it. A sentence
 * like that keeps the link route even when a family's door word is also in it («لخص لي اللينك ده»
 * carries «لخص», which is the study family's word), because what the person asked for is the page,
 * not the family's work. This is a guard on a route that stays, not a way into one.
 */
const READ_PAGE_VERB = /(لخص|تلخيص|ملخص|اقرا|اقرأ|قراءة|شوف|إيه\s*رأيك|ايه\s*رايك|summar|\bread\b|headline|عنوان\s*الخبر|اللي\s*في\s*الصفحة)/iu;

/** The most recent http(s) link in the conversation, newest first, or null. */
export function lastUrlInContext(context: string): string | null {
  const matches = String(context ?? "").match(new RegExp(URL_PATTERN.source, "giu")) ?? [];
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    const url = matches[i].replace(/[.,;:!?]+$/u, "");
    if (/^https?:\/\//iu.test(url)) return url;
  }
  return null;
}

/** The words for a page that could not be read. Names what failed, promises nothing, invents nothing. */
export function pageReadFailedReply(url: string, arabic = true): string {
  if (!arabic) {
    return `I could not open ${url} or read its content, so I will not summarise it from memory: a summary without the page is invention. Try the link again, or paste the text and I will summarise that.`;
  }
  return `مقدرتش أفتح الرابط ده (${url}) أو أقرا محتواه، فمش هألخصه من ذاكرتي: أي ملخص من غير قراءة يبقى تأليف. جرّب الرابط تاني، أو ابعتلي النص نفسه وأنا ألخصه.`;
}

const ARABIC_MARKS = /[\u064B-\u0652\u0670\u06D6-\u06ED\u0640]/gu;
/**
 * One form for comparing two pieces of text: no diacritics, no tatweel, one letter for the alef and
 * yeh/teh-marbuta variants, no punctuation, one space between words, lower case.
 */
export function normalizeForMatch(value: string): string {
  return String(value ?? "")
    .replace(ARABIC_MARKS, "")
    .replace(/[أإآٱ]/gu, "ا")
    .replace(/ى/gu, "ي")
    .replace(/ة/gu, "ه")
    .replace(/[\u200E\u200F\u202A-\u202E]/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .toLowerCase();
}

const QUOTED_SPANS: RegExp[] = [/«([^»]{6,200})»/gu, /"([^"]{6,200})"/gu, /“([^”]{6,200})”/gu, /\*\*([^*]{6,200})\*\*/gu];

/** Every piece of text an answer puts in quotes: the one place a headline can hide. */
export function quotedSpans(text: string): string[] {
  const source = String(text ?? "");
  const spans: string[] = [];
  for (const pattern of QUOTED_SPANS) {
    for (const match of source.matchAll(pattern)) {
      const span = String(match[1] ?? "").trim();
      if (span) spans.push(span);
    }
  }
  return [...new Set(spans)];
}

/**
 * The quoted spans in an answer that do not appear in the page it claims to be about. A quoted
 * headline that is not on the page is the exact failure this guard exists for, so it is checked on
 * the text rather than trusted to the prompt. Single words are skipped: they are words, not quotes.
 */
export function ungroundedSpans(answer: string, pageText: string): string[] {
  const page = normalizeForMatch(pageText);
  if (!page) return quotedSpans(answer);
  return quotedSpans(answer).filter((span) => {
    const wanted = normalizeForMatch(span);
    if (wanted.split(" ").filter(Boolean).length < 2) return false;
    return !page.includes(wanted);
  });
}

/**
 * The reply that may be shown for a link turn. Read succeeded: the text stands, unless it quotes
 * something the page does not contain, in which case it is replaced whole. Read failed or came back
 * empty: replaced whole, because any part of a summary would have come from memory.
 */
/** The tools whose whole job is reading a page the person pointed at. */
export const PAGE_READ_TOOLS: ReadonlySet<string> = new Set(["reading.link_summary", "reading.pdf_text"]);

/**
 * Whether this turn actually tried to read a page, and whether the read worked.
 *
 * The page-claim guard needs both facts, and it used to be given `readOk: false` on every turn that
 * carried a URL. That made it fire on turns that never read anything: on 14 Dec a contribution turn
 * produced its approval card and the guard replaced it with the page-read failure sentence, with empty
 * parentheses where the URL should be. A turn that produced a card is not a link turn that failed.
 */
export function pageReadOutcome(
  steps: ReadonlyArray<{ kind?: string; tool?: string; status?: string }>,
): { attempted: boolean; ok: boolean } {
  const reads = steps.filter((step) => step.kind === "tool" && typeof step.tool === "string" && PAGE_READ_TOOLS.has(step.tool));
  return { attempted: reads.length > 0, ok: reads.some((step) => step.status === "completed") };
}

export function guardPageClaims(
  text: string,
  options: { url: string | null; readOk: boolean; arabic?: boolean; pageText?: string },
): string {
  const url = options.url;
  if (!url) return String(text ?? "");
  const answer = String(text ?? "");
  if (!options.readOk || answer.trim().length === 0) return pageReadFailedReply(url, options.arabic !== false);
  if (options.pageText && ungroundedSpans(answer, options.pageText).length > 0) {
    return pageReadFailedReply(url, options.arabic !== false);
  }
  return answer;
}

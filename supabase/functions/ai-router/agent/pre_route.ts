// The deterministic pre-route: what happens before any model chooses a tool.
//
// Two decisions have left this module and they left the same way. requestedDocument read a word list
// to decide that a sentence was a request for a document; requestedImage read a word list to decide
// that a noun plus a make verb was a request for a picture. Both then built the thing without a model
// choosing anything, and both failed the same way: a word list cannot survive a person who phrases
// things unusually, and he does, constantly.
//
// What is left is the one thing a message can carry without any reading: a link. The link is in the
// message or it is not, so the page read stays here. The choice of whether to draw a picture belongs
// to the model, which sees media.image_generate as a tool with a typed prompt and calls it when the
// sentence asks for one. Nothing about a picture is decided by this file any more, in either
// direction: a sentence that asks for one reaches the same surface as a sentence that only mentions
// one, and the difference between them is the meaning the model reads.
//
// The module still carries the guard for the worst failure of the link route: a page that could not
// be read, then summarised from the model's memory. That reads as an answer, and it is invention.
// When the page was not read, the reply is the failure sentence and nothing else.

export type PreRoute =
  | { kind: "link"; url: string }
  /** The message points at a page ("الصفحة دي", "الرابط ده") and the conversation holds no link. */
  | { kind: "no_page" };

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
 * What to do with this message before the planner sees it. A link the message carries is read, because
 * that is the thing the person asked to receive and no reading of the sentence is needed to see it.
 *
 * A message that points at a page without carrying its link: "الصفحة دي", "الرابط ده", "اللي فوق".
 * This is how the fabricated headline got through the guard: no URL in the message meant no read was
 * attempted, so nothing could fail, and the model answered from memory about a page it never saw.
 */
const PAGE_REFERENCE = /(الصفح[ةه]\s*(دي|ده|دى|ديه)|الرابط\s*(ده|دي|دى|ديه)|اللينك\s*(ده|دي)|اللي\s*فوق|اللى\s*فوق|نفس\s*الصفح[ةه]|المقال\s*(ده|دي)|الخبر\s*(ده|دي)|في\s*الصفح[ةه]\s*دي|من\s*الصفح[ةه]|(?:الصفح[ةه]|المقال|الخبر|الرابط|اللينك|الموقع)\s*(?:اللي|اللى|التي)\s*بعته(?:ها|ه)?|that\s+(page|link|article)|the\s+(page|link|article)\s+(above|i\s+sent)|this\s+(page|link|article))/iu;

/**
 * Words that mean a mailbox, so a loose page phrase cannot swallow a mail request.
 *
 * On 13 Dec «هاتلي آخر إيميل وصلني، وعايز أعرف مين اللي بعته والموضوع» was answered with «مفيش عندي
 * صفحة أقراها ... ابعتلي الرابط»: the bare phrase «اللي بعته» read as «the page you sent», when in his
 * sentence it meant «who sent it». The page phrase now needs a page noun in front of it, and a mailbox
 * mention with no page noun is never a page reference.
 */
const MAILBOX_MENTION = /جيميل|جى ميل|جميل|بريدي|البريد|إيميلي|ايميلي|إيميل|ايميل|الايميل|الإيميل|رسائلي|\binbox\b|\bgmail\b|\be-?mail\b/iu;

/**
 * A verb that asks for the page itself: summarise it, read it, tell me what is in it. A sentence
 * like that keeps the page-read route even when a family's door word is also in it («لخص لي اللينك
 * ده» carries «لخص», which is the study family's word), because what the person asked for is the
 * page, not the family's work.
 */
const READ_PAGE_VERB = /(لخص|تلخيص|ملخص|اقرا|اقرأ|قراءة|شوف|إيه\s*رأيك|ايه\s*رايك|summar|\bread\b|headline|عنوان\s*الخبر|اللي\s*في\s*الصفحة)/iu;

/** An explicit page noun, which keeps the page route even when a mailbox is mentioned too. */
const PAGE_NOUN = /الصفح[ةه]|المقال|الخبر|الرابط|اللينك|الموقع/iu;

export function refersToPage(text: string): boolean {
  return PAGE_REFERENCE.test(String(text ?? ""));
}

/** The most recent http(s) link in the conversation, newest first, or null. */
export function lastUrlInContext(context: string): string | null {
  const matches = String(context ?? "").match(new RegExp(URL_PATTERN.source, "giu")) ?? [];
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    const url = matches[i].replace(/[.,;:!?]+$/u, "");
    if (/^https?:\/\//iu.test(url)) return url;
  }
  return null;
}

/**
 * What to do with this message before the planner sees it: read a link it carries, and resolve a page
 * reference against the conversation's own recent turns. If there is no link in either place, the
 * answer is that there is no page to read, never content.
 */
export function classifyPreRoute(
  text: string,
  context = "",
  options: { familyDoor?: boolean } = {},
): PreRoute | null {
  // A door word in the sentence means the person is doing something with the link, not asking about
  // the page it points at. The page read is not lost: the planner offers reading.link_summary to a
  // turn that carries a URL, so a skill that needs the page opens it from inside the family.
  if (options.familyDoor && !READ_PAGE_VERB.test(String(text ?? ""))) return null;
  const link = wantsLinkRead(text);
  if (link) return { kind: "link", url: link };
  if (refersToPage(text)) {
    // A mail request is not a page request, even when it says «اللي بعته».
    if (MAILBOX_MENTION.test(text) && !PAGE_NOUN.test(text)) return null;
    const fromContext = lastUrlInContext(context);
    return fromContext ? { kind: "link", url: fromContext } : { kind: "no_page" };
  }
  return null;
}

/** The words for a page reference with no link anywhere in the conversation. */
export function pageMissingReply(arabic = true): string {
  if (!arabic) {
    return "I do not have a page to read: your message has no link and neither do the recent turns. Send the link and I will read it. I will not answer from memory about a page I have not opened.";
  }
  return "مفيش عندي صفحة أقراها: رسالتك مفيهاش رابط، والرسايل اللي قبلها مفيهاش رابط كمان. ابعتلي الرابط وأنا أقراه. مش هأجاوب من ذاكرتي عن صفحة ما فتحتهاش.";
}

/** The words for a page that could not be read. Names what failed, promises nothing, invents nothing. */
export function pageReadFailedReply(url: string, arabic = true): string {
  if (!arabic) {
    return `I could not open ${url} or read its content, so I will not summarise it from memory: a summary without the page is invention. Try the link again, or paste the text and I will summarise that.`;
  }
  return `مقدرتش أفتح الرابط ده (${url}) أو أقرا محتواه، فمش هألخصه من ذاكرتي: أي ملخص من غير قراءة يبقى تأليف. جرّب الرابط تاني، أو ابعتلي النص نفسه وأنا ألخصه.`;
}

/**
 * A question whose answer is the page's own headline or title. It is answered with the page's own
 * words and never by a model: a model writing about a page it read can still produce a headline the
 * page does not carry, and that reads as an answer. Only consulted on a link turn.
 */
const HEADLINE_WORD = /(عنوان|عناوين|هيدلاين|\bheadline\b|\bheadlines\b|\btitle\b)/iu;
export function asksForHeadline(text: string): boolean {
  return HEADLINE_WORD.test(String(text ?? ""));
}

/**
 * The words for a page that opened and carries no headline of its own. It says exactly that and
 * names the URL, so it cannot be read as a headline from somewhere else.
 */
export function pageNoHeadlineReply(url: string, arabic = true): string {
  if (!arabic) {
    return `I opened ${url} and it has no visible headline or title of its own, so there is nothing to quote. I will not make one up: send another link, or ask me for a summary of what the page says.`;
  }
  return `فتحت الرابط ده (${url}) وما لقيتش فيه عنوان أو تيتر ظاهر أقتبسه، فمفيش عنوان أقولك عليه. مش هأخترع واحد: ابعتلي رابط تاني، أو اسألني ألخصلك اللي في الصفحة.`;
}

/** The page's own headline, quoted verbatim, with the URL under it. */
export function pageHeadlineReply(page: { title: string; headlines: string[] }, url: string, arabic = true): string {
  const first = String(page.headlines[0] ?? page.title ?? "").trim();
  const rest = page.headlines.slice(1, 4).map((line) => line.trim()).filter((line) => line && line !== first);
  if (arabic) {
    const lines = [`أول عنوان ظاهر في الصفحة: «${first}»`];
    if (rest.length) lines.push(`وبعده: ${rest.map((line) => `«${line}»`).join(" · ")}`);
    lines.push(`المصدر: ${url}`);
    return lines.join("\n");
  }
  const lines = [`The first headline on the page: "${first}"`];
  if (rest.length) lines.push(`Then: ${rest.map((line) => `"${line}"`).join(" · ")}`);
  lines.push(`Source: ${url}`);
  return lines.join("\n");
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
export const PAGE_READ_TOOLS: ReadonlySet<string> = new Set(["reading.link_summary", "reading.pdf_text", "reading.full_page"]);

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

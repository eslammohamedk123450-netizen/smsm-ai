// The deterministic pre-route: what happens before any model chooses a tool.
//
// Two requests have one right answer that does not need a planner: "make me a file" and "read this
// link". The planner was offered both skills and still answered with prose and formatting advice,
// so the choice is taken away from it. This module only decides; index.ts dispatches.
//
// It also carries the guard for the worst failure of the three: a link that could not be read, then
// summarised from the model's memory. That reads as an answer, and it is invention. When the page
// was not read, the reply is the failure sentence and nothing else.
import { chatRouteCanWrite, requestedFileKind, type FileKind } from "../file_delivery.ts";

export type PreRoute =
  | { kind: "document"; fileKind: "docx" | "pdf" }
  | { kind: "image" }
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

const WORD_WORD = /(\bdocx?\b|\bword\b|وورد|ورد\b)/iu;
const PDF_WORD = /(\bpdf\b|بي\s?دي\s?اف|بى\s?دى\s?اف)/iu;
/** "محتاج مستند PDF" asks for a file with no make verb, so the kind word plus a need word is the ask. */
const NEED_WORD = /(محتاج|عايز|عاوز|مطلوب|ممكن|تعملي|تعملى|need|want|please)/iu;

/** The document a message asks for, when the chat route can actually build it. */
export function requestedDocument(text: string): "docx" | "pdf" | null {
  const source = String(text ?? "");
  const kind: FileKind | null = requestedFileKind(source);
  if (kind && chatRouteCanWrite(kind)) return kind as "docx" | "pdf";
  if (!NEED_WORD.test(source)) return null;
  if (PDF_WORD.test(source)) return "pdf";
  if (WORD_WORD.test(source)) return "docx";
  return null;
}

const IMAGE_WORD = /(صورة|صوره|صور|رسمة|ارسم|ارسمي|\bimage\b|\bpicture\b|\bphoto\b|\bdraw\b)/iu;
/** A verb that means "make or change one". Without it, a passing mention of a picture is not an ask. */
const IMAGE_VERB = /(اعمل|أعمل|اعملي|أعملي|تعمل|تعملي|ارسم|ارسمي|عدّل|عدل|غيّر|غير|سوي|انشئ|أنشئ|generate|create|make|draw|edit|render)/iu;

/**
 * A request to make or edit a picture.
 *
 * Nothing can produce one today: no image model is switched on, so the honest answer is a sentence
 * rather than a planner turn. The planner used to take this request and fail at planning with a
 * message that hid the truth; this route says the truth instead.
 */
export function requestedImage(text: string): boolean {
  const source = String(text ?? "");
  return IMAGE_WORD.test(source) && IMAGE_VERB.test(source);
}

/** The honest sentence for an image request while no image model is switched on. */
export function imageUnavailableReply(arabic = true): string {
  if (!arabic) {
    return "Image generation is not switched on yet, so I will not make one. It opens as soon as an image model is switched on, and the same request comes back as a picture.";
  }
  return "توليد الصور مش متفعّل دلوقتي، فمش هأعمل صورة. هيفتح أول ما يتشغّل نموذج الصور، وساعتها نفس الطلب هيرجعلك صورة.";
}

/**
 * What to do with this message before the planner sees it. A file request wins over a picture, and
 * a picture wins over a link, because each earlier one is the thing the person asked to receive.
 *
 * A message that points at a page without carrying its link: "الصفحة دي", "الرابط ده", "اللي فوق".
 * This is how the fabricated headline got through the guard: no URL in the message meant no read was
 * attempted, so nothing could fail, and the model answered from memory about a page it never saw.

 * A message that points at a page without carrying its link: "الصفحة دي", "الرابط ده", "اللي فوق".
 * This is how the fabricated headline got through the guard: no URL in the message meant no read was
 * attempted, so nothing could fail, and the model answered from memory about a page it never saw.
 */
const PAGE_REFERENCE = /(الصفح[ةه]\s*(دي|ده|دى|ديه)|الرابط\s*(ده|دي|دى|ديه)|اللينك\s*(ده|دي)|اللي\s*فوق|اللى\s*فوق|نفس\s*الصفح[ةه]|المقال\s*(ده|دي)|الخبر\s*(ده|دي)|في\s*الصفح[ةه]\s*دي|من\s*الصفح[ةه]|اللي\s*بعته|اللى\s*بعته|that\s+(page|link|article)|the\s+(page|link|article)\s+(above|i\s+sent)|this\s+(page|link|article))/iu;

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
 * What to do with this message before the planner sees it. A file request wins over a link, because
 * the file is the thing the person asked to receive. A page reference with no link resolves against
 * the conversation's own recent turns; if there is no link there either, the answer is that there is
 * no page to read, never content.
 */
export function classifyPreRoute(text: string, context = ""): PreRoute | null {
  const document = requestedDocument(text);
  if (document) return { kind: "document", fileKind: document };
  if (requestedImage(text)) return { kind: "image" };
  const link = wantsLinkRead(text);
  if (link) return { kind: "link", url: link };
  if (refersToPage(text)) {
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

/**
 * The words for a file turn that produced no file. A report with no data is not a broken skill, it
 * is a missing input, and the sentence has to say which one so the person can supply it.
 */
export function documentFailureReply(reason: string, arabic = true): string {
  if (reason === "no_document_text") {
    return arabic
      ? "مفيش عندي البيانات اللي التقرير محتاجها (زي أرقام المبيعات)، ومش هأخترعها. ابعتلي الأرقام أو الملف اللي فيه البيانات وأنا أعملك ملف Word بيهم."
      : "I do not have the data this report needs, and I will not invent it. Send me the numbers or the file and I will build the Word file from them.";
  }
  if (reason === "skill_returned_no_file" || reason === "skill_threw") {
    return arabic
      ? "اتكتب المحتوى لكن الملف نفسه ما اتعملش، فمفيش ملف ولا رابط تحميل. جرّب تاني بعد شوية."
      : "The content was written but the file itself was not built, so there is no file and no download link. Try again in a moment.";
  }
  return arabic
    ? "ما اتعملش ملف فعلي في الرد ده، ومفيش رابط تحميل حقيقي. جرّب تاني بعد شوية."
    : "No real file was created in this reply and there is no real download link. Try again in a moment.";
}

/** The words for a page that could not be read. Names what failed, promises nothing, invents nothing. */
export function pageReadFailedReply(url: string, arabic = true): string {
  if (!arabic) {
    return `I could not open ${url} or read its content, so I will not summarise it from memory: a summary without the page is invention. Try the link again, or paste the text and I will summarise that.`;
  }
  return `مقدرتش أفتح الرابط ده (${url}) أو أقرا محتواه، فمش هألخصه من ذاكرتي: أي ملخص من غير قراءة يبقى تأليف. جرّب الرابط تاني، أو ابعتلي النص نفسه وأنا ألخصه.`;
}

/**
 * The reply that may be shown for a link turn. Read succeeded: the text stands. Read failed or came
 * back empty: the text is replaced whole, because any part of a summary would have come from memory.
 */
export function guardPageClaims(text: string, options: { url: string | null; readOk: boolean; arabic?: boolean }): string {
  const url = options.url;
  if (!url) return String(text ?? "");
  if (options.readOk && String(text ?? "").trim().length > 0) return String(text);
  return pageReadFailedReply(url, options.arabic !== false);
}

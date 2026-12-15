// Which tools go into the prompt for this message. The registry is large and every definition is paid
// for in tokens on every turn, which is what pushed work turns over the provider's per-minute limit.
// The rule is generous on purpose: a tool left out means the customer cannot do the thing at all, a
// longer prompt only costs tokens. So the text read is the last three customer messages plus the last
// assistant message (so "yes" and "go on" keep the tool of the request before them), and only a plain
// chat turn gets the small set. A work turn that matches nothing used to be offered everything, which
// is what made a work turn 8,900 prompt tokens; it now keeps the work floor (search, memory and the
// three file writers) and drops the long tail. A work turn that matches no keyword is exactly the turn
// where someone asked for a file in words we did not anticipate, so the writers never drop.
const fold = (s: string) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه');

const KW: Record<string, RegExp> = {
  translate: /(ترجم|translat|بالانجليزي|بالانجليزيه|بالعربي|بالفرنسي|english|arabic|french|لغه)/,
  proofread: /(صحح|تصحيح|مراجعه|راجع|تدقيق|دقق|proofread|اخطاء|املا|نحو|لغوي|صياغ|حسن)/,
  tashkeel: /(تشكيل|شكل|حركات|tashkeel|diacritic)/,
  formal_email: /(ايميل|بريد|email|mail|مراسل|رساله|رسايل|خطاب|رسمي)/,
  social_post: /(بوست|منشور|سوشيال|انستجرام|انستا|فيسبوك|فيس بوك|تويتر|لينكد|تيك توك|post|caption|كابشن|هاشتاج|تغريد|social)/,
  ad_copy: /(اعلان|اعلانيه|تسويق|حمله|دعائي|ترويج|شعار|slogan|ad copy|copy|وصف منتج|محتوي تسويقي|نص بيع)/,
  cover_letter: /(cover|خطاب تقديم|رساله تقديم|تغطيه|تقديم|وظيفه|job)/,
  official_request: /(طلب رسمي|خطاب|شكوي|التماس|تظلم|اجازه|استقال|رسمي|رساله رسميه|مذكره|جهه|وزاره|اداره|مدير)/,
  link_summary: /(https?:|www\.|\.com|\.net|\.org|رابط|لينك|link|لخص.*صفحه|موقع)/,
  application: /(التحاق|منحه|scholarship|statement|motivation|دافع|قبول|جامعه|ماجستير|دكتوراه|تقديم|application)/,
  content_ideas: /(افكار|فكره|ايديا|ideas|محتوي|خطه|تقويم|ريلز|فيديوهات|مواضيع|قنا[هة]|content)/,
  cv_write: /(سيره|cv|resume|ريزيوم|سي في|وظيفه|توظيف|biodata)/,
  cv_match: /(سيره|سيرتي|سيرتك|سيرته|cv|resume|ريزيوم|سي في|وظيفه|توظيف|اعلان وظيف|match|تطابق|قارن|ats)/,
  cv_tailor: /(سيره|cv|resume|ريزيوم|سي في|وظيفه|توظيف|تعديل سيره|tailor)/,
  invoice_extract: /(فاتور|invoice|ايصال|receipt|اجمالي|بيانات فاتور)/,
  ocr_ar: /(ocr|استخراج نص|نص من|اقرا|قراءه|صوره|صور|scan|مسح ضوئي|ممسوح|حول.*نص)/,
  meeting_notes: /(اجتماع|محضر|meeting|ملاحظات|تفريغ|مكالمه|minutes)/,
  voice_summary: /(صوتي|فويس|تسجيل|voice|audio|ريكورد|رساله صوتيه|ملخص صوت|مقطع)/,
  interview: /(مقابل|انترفيو|interview|تدريب|اسئله مقابل|محاكاه|تحضير)/,
  study_material: /(لخص|ملخص|بطاقات|فلاش|اسئله|اختبار|امتحان|مذاكر|شرح|حل|مادع|مادة|كتاب|محاضر|pdf|summary|quiz|flashcard|study)/,
  // The file tools, now filterable. Each pattern is a request for that file, not for any file: a
  // "جدول" asks for a sheet, "تقرير" or "وورد" asks for a document, and print-to-PDF asks for a pdf.
  make_docx: /(وورد|word|docx|مستند|تقرير|مقال|خطاب|سيره ذاتيه|ملف نصي|(?:اكتب|اعمل|انشئ|جهز|صمم|اطلع|اعطني|اديني|عايز|عاوز|محتاج|اريد|حول|صدر).{0,25}(?:صفحه|صفحات|ورقه|ورقات))/,
  make_xlsx: /(اكسل|excel|xlsx|جدول|شيت|sheet|ميزانيه|حسابات|مصروفات)/,
  make_pdf: /(بي دي اف|pdf|اطبع|طباعه|برنت|print)/,
  // A deck is its own deliverable. These words used to live on make_docx, which is why a request for
  // slides came back as a Word document. There is no make_pptx tool in the chat yet, so matching here
  // only keeps make_docx from claiming the request; the turn then answers honestly instead of shipping
  // the wrong format.
  make_pptx: /(powerpoint|pptx|بوربوينت|عرض\s*تقديمي|شرائح|سلايد|slides?)/,
};

/** Tools that are never filtered out: search and memory. The three file tools are filtered like any
 *  other: they used to have no keyword entry, which kept them in every prompt by accident - a plain
 *  "who are you" carried a docx, an xlsx and a pdf definition it could not possibly use. */
export const ALWAYS = new Set(['web_search', 'save_memory', 'clear_memory']);

/**
 * What a work turn keeps when no keyword matched. Search and memory as ever, plus the three file
 * writers: make_docx, make_pdf and make_xlsx stay even while a writer is known to be flaky, because a
 * turn that names no tool we recognise is the one most likely to be a plain "make me a file" in words
 * we did not anticipate. Drop the long tail, never the writers.
 */
export const WORK_FLOOR = new Set([...ALWAYS, 'make_docx', 'make_pdf', 'make_xlsx']);

/**
 * Tools that answer in the chat out of the customer's own material. A file request in the same breath
 * must not hide them: on 6 Dec a study request was narrowed to the three writers, study_material was
 * never offered, and the model answered a study request with the credit price list. Narrowing may only
 * remove a tool the turn does not need, so anything the customer's own words name is carried through.
 */
export const KEEP_WITH_FILES = ['study_material', 'cv_match', 'cv_tailor', 'interview'];

/** Which of these tools the customer's words name, by the same keywords that decide the prompt. */
export function namedTools(text: string, allowed: readonly string[]): string[] {
  const t = fold(String(text ?? ''));
  if (!t) return [];
  return allowed.filter((n) => KW[n] instanceof RegExp && KW[n].test(t));
}

export interface SelectInput {
  names: string[];
  lane: 'work' | 'chat';
  /** The tool whose own page the customer is on (/tool?id=...). Its page always offers it: a person
   *  standing on the translate page asking a sentence is asking for translation, whatever words they
   *  used. Without this the keyword filter could drop the tool the page exists for. */
  pageTool?: string;
  userTexts: string[];
  lastAssistant: string;
  hasAttachments: boolean;
  hasDocs: boolean;
}

/** The names to offer, in their original order. Only names the filter knows can be dropped. */
export function selectToolNames(inp: SelectInput): { offered: string[]; dropped: string[]; mode: string } {
  const text = fold([...inp.userTexts.slice(-3), inp.lastAssistant.slice(0, 600)].join('\n'));
  const filterable = inp.names.filter((n) => KW[n] && !ALWAYS.has(n));
  const hits = new Set(
    filterable.filter((n) => KW[n].test(text) || (inp.hasAttachments && ['invoice_extract', 'ocr_ar', 'cv_tailor', 'cv_match', 'voice_summary'].includes(n)) || (inp.hasDocs && n === 'study_material'))
  );
  let keep: Set<string>;
  let mode: string;
  const fileAsk = /(جدول|اكسل|excel|xlsx|وورد|word|docx|pdf|مستند|ملف|تقرير|عرض سعر|فاتوره|خطه|ميزانيه|جدول زمني|بحث|ابحث|سعر اليوم|اخبار|search)/.test(text);
  if (hits.size === 0 && inp.lane === 'work') {
    // Nothing matched: keep the floor and anything the filter cannot judge. The file writers stay
    // whatever the words were, because an empty list is worse than a wrong tool: a wrong tool can be
    // corrected in the conversation and an empty one cannot be corrected at all. A file keyword now
    // only decides which mode we report, not whether the writers survive.
    keep = new Set(inp.names.filter((n) => WORK_FLOOR.has(n) || !KW[n]));
    mode = fileAsk ? 'files' : 'none_no_match';
  } else {
    keep = new Set(inp.names.filter((n) => !KW[n] || ALWAYS.has(n) || hits.has(n)));
    mode = hits.size ? 'matched' : fileAsk ? 'files' : 'chat_small';
  }
  // Composition rule, and it is why this file changed twice in one night: two filters in a row must not
  // be able to remove the tool the first one narrowed to. `toolsForTurn` cuts the catalogue to the
  // writers when the turn asks for a file; if this filter then empties that set, the turn has no tool
  // at all and cannot succeed by any path. A turn that named a file keeps the writers.
  // The union does not reuse `fileAsk`, because that also carries the search words (بحث، ابحث، اخبار)
  // and a search turn does not need a docx definition.
  const writeVerb = /(اكتب|اعمل|انشئ|انشاء|جهز|سوي|صمم|اطلع|اعطني|اديني|عايز|عاوز|محتاج|اريد|حول|صدر|make|create|generate)/.test(text);
  const fileWord =
    /(جدول|اكسل|excel|xlsx|وورد|word|docx|pdf|مستند|ملف|تقرير|عرض سعر|فاتوره)/.test(text) ||
    (writeVerb && /(صفحه|صفحات|ورقه|ورقات)/.test(text));
  if (fileWord) for (const n of inp.names) if (WORK_FLOOR.has(n)) keep.add(n);
  if (inp.pageTool && inp.names.includes(inp.pageTool)) keep.add(inp.pageTool);
  return {
    offered: inp.names.filter((n) => keep.has(n)),
    dropped: inp.names.filter((n) => !keep.has(n)),
    mode,
  };
}

/**
 * Tools the customer's own words asked for, out of the set that was offered. Used after the turn as an
 * honesty check: a tool that was offered and matched the request but was never called means the model
 * answered from its own head, unguarded and uncharged - the one failure a token count cannot show.
 * Only the latest message is read, so a request two turns ago cannot make this fire.
 */
export function wantedFromText(text: string, offered: string[]): string[] {
  const t = fold(text);
  return offered.filter((n) => (PRIMARY[n] ?? KW[n]) && !ALWAYS.has(n) && (PRIMARY[n] ?? KW[n]).test(t));
}

/**
 * The tight pattern per skill, for counting only. KW above errs toward offering a tool, which is right
 * for the prompt and wrong for a number we act on: "حساب انستجرام" is a flower-shop request, not a
 * study request, yet the loose table offered study_material for it. These patterns ask for the skill
 * itself, usually an ask-verb with its object. A skill with no pattern here falls back to KW.
 */
const PRIMARY: Record<string, RegExp> = {
  translate: /(ترجم|ترجمه|translate|translation)/,
  proofread: /(صحح|تصحيح|دقق|تدقيق|proofread|راجع النص|مراجعه لغويه)/,
  tashkeel: /(تشكيل|شكل النص|حط حركات|tashkeel|diacritic)/,
  formal_email: /((اكتب|حرر|صيغ|جهز|ارسل).{0,20}(ايميل|بريد|email|mail))|((ايميل|بريد|email).{0,15}(رسمي|طلب|اعتذار|شكوى|استقاله))/,
  social_post: /(بوست|منشور|كابشن|caption|بوستات|post about|social post)/,
  ad_copy: /(نص اعلاني|اعلان|اعلانيه|شعار|slogan|ad copy|وصف منتج|كوبي رايتنج)/,
  cover_letter: /(خطاب تقديم|رساله تقديم|cover letter)/,
  official_request: /(طلب رسمي|خطاب رسمي|شكوى|تظلم|التماس|طلب اجازه|استقاله|مذكره رسميه)/,
  link_summary: /(https?:\/\/|www\.|لخص.{0,15}(الصفحه|الرابط|الموقع|الفيديو)|summary of)/,
  application: /(statement of purpose|خطاب دافع|منحه|scholarship|تقديم للجامعه|التحاق|motivation letter)/,
  content_ideas: /(افكار|ideas|خطه محتوى|تقويم محتوى|مواضيع محتوى)/,
  cv_write: /((اكتب|اعمل|جهز|سوي).{0,15}(سيره|cv|resume))|(سيره ذاتيه)/,
  cv_match: /((طابق|تطابق|match).{0,25}(سيره|cv|وظيفه))|((سيره|cv).{0,20}(اعلان وظيف|وظيفه))/,
  cv_tailor: /((عدل|تعديل|خصص|ظبط).{0,20}(سيره|cv))/,
  invoice_extract: /((استخرج|اقرا|فرغ|حلل).{0,20}(فاتور|ايصال|receipt))|(فاتوره)/,
  ocr_ar: /(ocr|استخراج النص|نص من صوره|حول الصوره|اقرا الصوره)/,
  meeting_notes: /(محضر|ملاحظات اجتماع|meeting notes|فرغ الاجتماع|دقائق الاجتماع)/,
  voice_summary: /((لخص|ملخص|فرغ).{0,20}(صوت|تسجيل|فويس|voice|audio))|(voice summary)/,
  interview: /(مقابله شخصيه|انترفيو|interview|تحضير للمقابله|اسئله المقابله)/,
  // The loose table's two-letter "حل" matches inside "لمحل" (for a shop), so a flower-shop request
  // read as a study request. The tight pattern asks for studying, not for a word that contains it.
  study_material: /(لخص|ملخص|بطاقات|فلاش كاردز|اسئله|اختبار|امتحان|مذاكره|شرح|اشرحلي|study|summary|quiz|flashcard)/,
};



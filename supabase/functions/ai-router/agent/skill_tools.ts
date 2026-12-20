// Which skills the planner is offered.
//
// The executor has always been able to run a skill by id: index.ts looks the name up with
// `isSkillTool` and hands it to runSkill. What it never got was a planner that could ask for one.
// The surface the planner sees came from the database rows alone, so a request for a Word file had
// no tool to call, the model wrote the article in prose, and the turn ended as "no tool ran".
//
// This module builds the missing half. It offers only skills that cost nothing to run: pure code
// and the model pool the chat already uses. No provider key, no per-use vendor charge. Every
// metered skill stays out on purpose (invoice extraction, OCR, the connected accounts),
// because the launch is free and a metered skill must not be reachable in free mode.
//
// The media family is the one addition: image out, image edit, speech out, speech in. It spends a
// provider call on the platform's own key and never a credit of the person's, and the Studio shows
// the same four tiles, so leaving it off this list was the reason a picture request in the chat
// ended as "no tool ran" while the Studio tile sat there working.
//
// The list is intent-gated, not "all 130 skills": the tool block is paid for on every turn, so a
// plain question carries none of it.
import { featureFor } from "../../_shared/memory_scopes.ts";
import { matchesArabic, normalizeArabicText } from "../../_shared/arabic_normalize.ts";
import { getSkill, isSkillTool, SKILLS } from "../skills/registry.ts";
import type { SkillSpec } from "../skills/types.ts";
import type { AgentTool } from "./orchestrator.ts";

const URL_PATTERN = /https?:\/\/[^\s<>"')\]]+/iu;
const FILE_WORDS = /(ملف|مستند|docx|pdf|word|excel|xlsx|pptx|powerpoint|csv|تقرير|عرض\s*تقديمي|report)/iu;
const SPREADSHEET_WORDS = /(excel|xlsx|شيت|سبريدشيت|جدول\s*بيانات|spreadsheet)/iu;
const SLIDES_WORDS = /(pptx|powerpoint|عرض\s*تقديمي|سلايد|شرائح|presentation|slides)/iu;
const PDF_LINK = /https?:\/\/[^\s<>"')\]]+\.pdf(?:[?#][^\s]*)?/iu;

/** A verb that means "make one". "اقرأ الصورة دي" is a read, not this. */
const MAKE_VERB = /(اعمل|أعمل|اعملي|أعملي|تعمل|تعملي|ارسم|ارسمي|ارسملي|سوي|سوّي|انشئ|أنشئ|اصنع|generate|create|make|draw|render)/iu;
/**
 * A change asked for by name. Matched word by word, not by substring: "صغيرة" carries "غيرة"
 * inside it, and a substring match turned every kitten picture into an edit request.
 */
const EDIT_ROOTS = ["عدل", "غير", "بدل", "شيل", "احذف", "امسح", "edit", "change", "remove", "replace"];
const WANT_WORD = /(عايز|عاوز|محتاج|محتاجة|أريد|اريد|عاوزة|want|need)/iu;
/** The thing itself: a picture, a drawing, a logo, a poster. */
const PICTURE_WORD = /(صور[ةه]|صور|رسم[ةه]|لوجو|شعار|تصميم|بوستر|بانر|image|picture|photo|drawing|logo|poster|banner)/iu;
/** A picture that already exists, so an edit has something to work on. */
const EXISTING_PICTURE = /(الصور[ةه]|الصور|الرسم[ةه]|المرفق|اللي بعته|اللى بعته|اللي في المكتبة|the (image|picture|photo)|this (image|picture|photo)|attached)/iu;
/** The part of a picture an edit names without calling it a picture. */
const PICTURE_PART = /(خلفي|لون|background|colou?r)/iu;
/** Sound coming out: a voice note read from text. */
const SPEECH_WORD = /(صوت|بصوت|فويس|voice|audio|mp3|نطق|speech|tts)/iu;
const SPEAK_VERB = /(اقرا|اقرأ|قراها|اقرالي|قول|قولي|قولها|انطق|سجل|سجّل|حوّل|حول|read|say|speak|record|convert)/iu;
/** Sound going in: a recording turned into text. */
const TRANSCRIBE_WORD = /(فرّغ|فرغ|تفريغ|transcri|تحويل\s*الصوت|الصوت\s*لنص|نص\s*المقطع|نص\s*التسجيل|كلام\s*المقطع|subtitle)/iu;

/**
 * The words of the message, with the vowel marks dropped and any attached و/ب/ف/ك peeled off the
 * front of each one. The marks matter: a shadda is not a letter, so a naive split cuts "عدّل" in two.
 */
function wordsOf(source: string): string[] {
  return source
    .split(/[^\p{L}\p{N}\p{M}]+/u)
    .filter(Boolean)
    .map((word) => word.replace(/\p{M}+/gu, "").replace(/^[وبفك]/, ""));
}

/**
 * The media skills this message asks for. Intent only: whether the platform can actually run one is
 * the capability gate's question, and it answers with a sentence rather than a dead end.
 */
export function mediaSkillIntents(text: string): string[] {
  const source = String(text ?? "");
  if (!source.trim()) return [];
  const words = wordsOf(source);
  const asked: string[] = [];
  const picture = PICTURE_WORD.test(source);
  const making = MAKE_VERB.test(source) || WANT_WORD.test(source);
  const editing = words.some((word) => EDIT_ROOTS.some((root) => word === root || word.startsWith(root)));
  if (picture && making && !editing) asked.push("media.image_generate");
  if (editing && (picture || PICTURE_PART.test(source)) && (EXISTING_PICTURE.test(source) || PICTURE_PART.test(source))) {
    asked.push("media.image_edit");
  }
  if (SPEECH_WORD.test(source) && SPEAK_VERB.test(source)) asked.push("media.text_to_speech");
  if (TRANSCRIBE_WORD.test(source)) asked.push("media.transcribe");
  return asked;
}

/**
 * The skills this module is allowed to offer. Adding a name here is a promise that running it costs
 * nothing: no provider key and no per-use charge. A metered skill in this set would be reachable in
 * free mode, which is the one thing the owner ruled out.
 */
export const FREE_SKILLS: ReadonlyArray<string> = [
  "document.word",
  "document.pdf",
  "document.excel",
  "document.presentation",
  "reading.link_summary",
  "reading.pdf_text",
];

/**
 * The media skills. They are not free in the credits sense: each one spends one provider call on the
 * platform's own key, and none of them ever shows the person a credit, a price or a provider name.
 * They are offered because the Studio already shows these four tiles, and a tile the chat cannot
 * reach is exactly the disagreement this list removes.
 */
export const MEDIA_SKILLS: ReadonlyArray<string> = [
  "media.image_generate",
  "media.image_edit",
  "media.text_to_speech",
  "media.transcribe",
];

/**
 * The door to each family: the words that ask for it, and the skills behind that door.
 *
 * A family goes in this table only when its skills are actually ready and cost the person nothing:
 * pure code, the chat model pool, or the person's own connected account. A metered skill is never
 * listed (OCR, invoice extraction, the infographic, deep search). Offering a broken tool is worse
 * than offering none, which is why this table is shorter than the registry.
 *
 * The vault is in, and only now: it was left out while its migration had not landed, and that
 * reason expired when the tables and the five suly_service_vault_* functions arrived. Its door is
 * deliberately narrow. There is no bare مفتاح, no bare باسورد and no bare key, because a question
 * about a password is not an ask about his vault; a putting-away verb fires only when the message
 * also points at a particular secret (ده, بتاعي, الجديد, this, my, new); and a listing verb fires
 * on a plural secret noun, because in his own app "اعرض لي المفاتيح" can only mean his vault.
 *
 * The connector families spend nothing of the platform's: they read and write an account the person
 * already connected, and they say so in one sentence until that account is connected. Only the asks
 * a real message makes are listed - the rest of Gmail's twenty-two stay behind the generic
 * connector tool that was already in the surface.
 */
export const FAMILY_OFFERS: Record<string, { intent: RegExp; skills: ReadonlyArray<string> }> = {
  writing: {
    intent: /(اكتب|أكتب|اكتبلي|اكتب لي|ترجم|ترجمة|صحّح|صحح|تدقيق|تشكيل|شكّل|خطاب|رسالة\s*رسمية|ايميل\s*رسمي|إيميل\s*رسمي|بوست|منشور|اعلان|إعلان|كفر\s*ليتر|translate|proofread|rewrite|ad\s*copy|cover\s*letter)/iu,
    skills: [
      "writing.translate",
      "writing.proofread",
      "writing.tashkeel",
      "writing.formal_email",
      "writing.social_post",
      "writing.ad_copy",
      "writing.cover_letter",
      "writing.application",
      "writing.official_request",
      "writing.content_ideas",
    ],
  },
  study: {
    intent: /(لخّص|لخص|تلخيص|اشرح|اشرحلي|بطاقات|فلاش\s*كارد|امتحان|كويز|خطة\s*مذاكرة|مذاكرة|study|flashcards|quiz|summar)/iu,
    skills: ["study.summary", "study.explain", "study.flashcards", "study.quiz", "study.plan"],
  },
  cv: {
    // Normalised form: the definite article is how the language is written, and «السيرة الذاتية» used to
    // match neither this list nor the work list (14 Dec).
    intent: /(سي\s*في|سيره\s*ذاتيه|cv|resume|وظيفه|مقابله\s*عمل|job\s*description)/iu,
    skills: ["cv.write", "cv.match", "cv.tailor"],
  },
  content: {
    intent: /(محتوى|هاشتاج|هاشتاجات|كاروسيل|أفكار\s*بوست|بوست|منشور|content|hashtags|carousel|\bpost\b)/iu,
    skills: ["content.write_post", "content.post_variants", "content.hashtags", "content.image_brief", "content.carousel_outline"],
  },
  design: {
    intent: /(لوجو|شعار|برومبت|وصف\s*صورة|انفوجرافيك|إنفوجرافيك|logo|image\s*prompt)/iu,
    skills: ["design.image_prompt", "design.logo_svg"],
  },
  site: {
    // A build verb AND the thing, because "الموقع ده" is a question about a page, not a request to
    // make one.
    intent: /(اعمل|أعمل|اعملي|ابني|ابنلي|انشئ|أنشئ|build|create|make)[^.]{0,40}(موقع|صفحة\s*هبوط|لاندنج|website|landing\s*page|web\s*page)/iu,
    skills: ["site.build_page", "site.build_site"],
  },
  montage: {
    intent: /(مونتاج|لقطات|ستوري\s*بورد|storyboard|shot\s*list)/iu,
    skills: ["montage.plan"],
  },
  voice: {
    intent: /(ملاحظات\s*اجتماع|ملخص\s*صوتي|مقابلة|meeting\s*notes|voice\s*summary|interview)/iu,
    skills: ["voice.meeting_notes", "voice.notes", "voice.voice_summary", "voice.interview"],
  },
  gmail: {
    intent: /(ايميل|إيميل|بريد|جيميل|انبوكس|inbox|gmail|email|mailbox)/iu,
    skills: [
      "gmail.search",
      "gmail.read_thread",
      "gmail.list_threads",
      "gmail.find",
      "gmail.list_attachments",
      "gmail.download_attachment",
      "gmail.create_draft",
      "gmail.send_message",
    ],
  },
  calendar: {
    intent: /(موعد|مواعيد|ميعاد|اجتماع|كالندر|تقويم|agenda|calendar|event)/iu,
    skills: [
      "calendar.list_events",
      "calendar.search_events",
      "calendar.availability",
      "calendar.propose_event",
      "calendar.create_event",
      "calendar.update_event",
    ],
  },
  drive: {
    intent: /(درايف|جوجل\s*درايف|google\s*drive|drive)/iu,
    skills: ["drive.search", "drive.read_file", "drive.search_content", "drive.download", "drive.file_metadata"],
  },
  github: {
    // «المستوضع» is how his voice note spells «المستودع» (13 Dec 01:20), and with none of these
    // words matching, the turn never reached GitHub at all: no tool, no repo list, and a prompt line
    // telling him to flip a switch in the app.
    // «من حساب <handle>» is the same request said without the word ريبو: on 14 Dec «اقرا الملف من
    // حساب eslammohamedk123450-netizen» opened documents only, so no GitHub tool was on the surface
    // and the turn could not read anything. The shape is a handle, not the word «حساب»: a bare word
    // would open GitHub for every sentence about a bank account, which is the filter he hates
    // rebuilt in the floor.
    intent: /(جيت\s*هاب|جيتهاب|ريبو|ريبوزيتوري|repository|\brepo\b|مستودع|مستوضع|مستودعات|برانش|\bbranch\b|بول\s*ريكوست|pull\s*request|\bcommit\b|حساب\s+(?=[A-Za-z0-9._-]*[A-Za-z])[A-Za-z0-9][A-Za-z0-9._-]{2,})/iu,
    skills: [
      "github.search_repos",
      "github.read_file",
      "github.list_issues",
      "github.list_pull_requests",
      "github.search_code",
      "github.pr_diff",
    ],
  },
  research: {
    // A depth word, never the word «ابحث». Measured 15 Dec: `web.search` is one call and already
    // works, while this skill spends a search call and then opens pages, so a plain «ابحث عن آخر
    // أخبار الذهب» must keep taking the cheap path.
    //
    // The gate calls it flat, the database calls it flat (`skill_billing_modes`), and its spend is
    // bounded by numbers in code: one search call, at most DEEP_SEARCH_MAX_PAGES pages.
    intent: /(ابحث(?:لي|لى|لنا)?\s*(?:ب?(?:عمق|تعمق|عميق))|بحث\s*(?:معمق|معمّق|عميق|موسع|شامل)|(?:deep\s*(?:search|research))|(?:ابحث|دور|فتّش|بحث)\s*(?:لي|لى)?\s*(?:ب?(?:عمق|تعمق))\s*(?:عن|في|على)?|هات\s*(?:لي|لى)?\s*مصادر|بمصادر|مع\s*المصادر)/iu,
    skills: ["research.deep_search"],
  },
  goals: {
    // «أهدافي», the daily check-in, and the name he gave his agent. The words are the ones he uses
    // for the feature, not the tool ids, so "عايز أوصل لـ ٥٠٠ كلمة" is matched by "أوصل" and by the
    // goal words around it rather than by a name nobody says.
    intent: /(أهداف|اهداف|هدف|أوصل|اوصل|وصلت|متابع|أتابع|اتابع|تابعت|check\s*-?\s*in|streak|ستريك|تقدم|اسمك|سمّيك|سميك|أناديك|اناديك|ناديك|شخصيتك|شخصية\s*(?:ال)?وكيل|persona)/iu,
    skills: ["goals.list", "goals.create", "goals.update", "goals.checkin", "persona.get", "persona.set"],
  },
  vault: {
    intent: /(?:خزنت[يه]|الخزنة|خزنة\s*(?:ال)?أسرار|\bvault\b)|(?:ضيف|ضيّف|أضف|اضف|حط|احفظ|خزّن|خزن|سجّل|سجل|خد|store|save|add|put)\s+(?:لي\s+|please\s+)?(?:ال)?(?:مفتاح|سر|باسورد|كلمة\s*السر|توكن|رمز|api\s*key|key|secret|token|password|credential)[^\n]{0,24}?(?:ده|دي|دول|هذا|هذه|بتاعي|بتاعى|الجديد|الجديدة|جديد|جديدة|this|that|these|my|new)|(?:ضيف|ضيّف|أضف|اضف|حط|احفظ|خزّن|خزن|سجّل|سجل|خد|store|save|add|put)\s+(?:لي\s+|please\s+)?(?:ده|دي|دول|هذا|هذه|بتاعي|بتاعى|الجديد|الجديدة|جديد|جديدة|this|that|these|my|new)\s+(?:مفتاح|سر|باسورد|كلمة\s*السر|توكن|رمز|api\s*key|key|secret|token|password|credential)|(?:اعرض|وريني|ورّيني|قولي|هات|list|show)\s+(?:لي\s+|my\s+|the\s+)?(?:ال)?(?:مفاتيح|أسرار|اسرار|secrets|keys|tokens|credentials)/iu,
    skills: ["vault.list", "vault.request_secret", "vault.request_permission"],
  },
  company: {
    // The virtual company: his company, the orders he sends it, the manager's questions and the
    // people at its desks. The words are the ones he uses for the company itself. «قسم» is left out
    // on purpose: it is an oath in ordinary speech («قسم بالله»), and one word that common would
    // open six tools on a sentence that never asked for work.
    intent: /(شركتي|شركة|شركات|الشركة|company|وظّف|وظف|وظّفلي|التوظيف|هيوظف)/iu,
    skills: [
      "company.state",
      "company.create",
      "company.order",
      "company.answer",
      "company.hire",
      "company.schedule",
    ],
  },
  invites: {
    // His own invite link and who came in through it. The words match `isInviteRequest` in
    // `_shared/invite_context.ts`, so the prompt block and the tools open on the same sentence.
    intent: /(دعو[ةهاتي]|دعوات|invit|referr|مين\s+دخل|كام\s+واحد\s+دخل|who\s+joined)/iu,
    skills: ["invites.link", "invites.joined"],
  },
  tasks: {
    // Reminders and scheduled work. This family was in the registry and not in this table, which is
    // why «فكريني بعد عشر دقايق أشرب مياه» was answered with advice to use a reminders app on
    // 15 Dec: the planner never offered the tool, so no model could call it. The words are his,
    // not a work-verb list: «فكريني» and «ذكرني» and «نبهني» are how a reminder is actually asked
    // for, and «كل يوم»/«كل أسبوع» is how a schedule is.
    intent: /(فكرني|فكريني|فكّرني|فكّريني|ذكرني|ذكّرني|ذكريني|نبهني|نبّهني|تذكير|تذكيري|ريمايندر|remind|reminder|مهمة|مهام|مهمتي|تابعلي|تابع\s+لي|كل\s*يوم|كل\s*أسبوع|كل\s*اسبوع|كل\s*ساعة|كل\s*كام\s*ساعة|task|schedule)/iu,
    skills: ["task.create", "task.list", "task.set_state", "task.run_now"],
  },
  contributions: {
    // What he contributed to the product's own skills, and what the proof decided. Submitting a new
    // link is not here: `functions/v1/contributions` is not deployed, so there is nothing to send to.
    intent: /(مساهم[ةهاتي]|مساهمات|أساهم|اساهم|ساهم|contribut)/iu,
    skills: ["contributions.mine", "contributions.community", "contributions.add"],
  },
};

/**
 * The one derivation of "which feature is this turn in".
 *
 * Both sides of the memory tag call this: the read (to decide which tagged rows may load) and the
 * write (to decide what a new row is tagged with). Two derivations would drift, and a row written
 * under one answer and read under another is worse than an untagged row, because it looks tagged.
 */
export function turnFeatureFor(text: string): string | null {
  return featureFor(text, FAMILY_OFFERS);
}

/**
 * Whether the sentence carries a family's own door words, whatever link sits inside it.
 *
 * A bare URL used to be enough to send a turn down the page-read route, and that was right while a
 * link meant curiosity. It stopped being right once families take a link as their input: «ساهم بيه»
 * with a GitHub link is a contribution, not a page to summarise, and «ابعت اللينك ده لشركتي» is an
 * order to the company. The door words are the test, so a link on its own keeps the page read, and
 * a turn that opens a door can still read the page inside the skill that wants it.
 */
export function opensFamilyDoor(text: string): boolean {
  const value = String(text ?? "");
  if (!value.trim()) return false;
  return Object.values(FAMILY_OFFERS).some((offer) => offer.intent.test(value));
}

/** Every skill a family door can open. */
const FAMILY_SKILLS: ReadonlyArray<string> = Object.values(FAMILY_OFFERS).flatMap((offer) => [...offer.skills]);

/**
 * One line per family, in the words a person uses, for the plain-chat prompt.
 *
 * Plain chat builds no tool list at all, so the model answering there knew nothing about the skills
 * that exist: asked for his calendar it said it could not see one, and asked what she can do it
 * named none of them. This index is what she knows in that mode - what exists, in his words, and
 * the phrase that opens each door - so a request that falls in one of them is answered with the
 * work she will do instead of a refusal.
 *
 * It is a list of doors, not of skills: 183 ids would cost more than the reply. Every family in
 * FAMILY_OFFERS must appear here, and skill_tools_test.ts fails on one that does not.
 */
export const FAMILY_SUMMARY: Record<string, string> = {
  documents: "ملفات: مستند Word أو PDF أو Excel أو PowerPoint أو ملف نصي عادي، وبيرجعلك رابط تحميل.",
  reading: "روابط وPDF: تلخيص رابط أو استخراج نص من ملف PDF.",
  research: "بحث حي بعمق: يفتح الصفحات ويجيب مصادر اتقريت فعلاً، للأسئلة اللي محتاجة أكتر من إجابة سريعة.",
  media: "صور وصوت: توليد صورة أو تعديل صورة موجودة، وتحويل نص لصوت أو تسجيل لنص.",
  calendar: "مواعيدك: تقرا الكالندر، تدور في المواعيد، وتقولك أوقاتك الفاضية.",
  gmail: "الإيميل: تقرا آخر الرسايل، تدور في الإنبوكس، وتكتب مسودة.",
  github: "جيت هاب: تقرا ملفات وريبوهات وإيشوز وبرانشات وطلبات دمج، وتدور في الكود.",
  drive: "جوجل درايف: تدور في ملفاتك وتقراها.",
  writing: "كتابة: ترجمة، تدقيق، تشكيل، خطاب رسمي، بوست.",
  study: "دراسة: تلخيص، شرح، فلاش كاردز، كويز، خطة مذاكرة.",
  cv: "سيرة ذاتية: كتابة وتظبيط ومطابقة إعلان وظيفة.",
  content: "محتوى: بوستات وهاشتاجات وكاروسيل.",
  design: "تصميم: وصف صورة ولوجو SVG.",
  site: "موقع أو لاندنج: تبنيه كصفحة حقيقية.",
  montage: "مونتاج: خطة لقطات وستوري بورد.",
  voice: "صوت: تفريغ تسجيل وملخص اجتماع.",
  goals: "أهداف: أهدافك والمتابعة اليومية.",
  vault: "خزنة: تحفظ سر أو مفتاح وتديره.",
  company: "شركة: حالة شركتك وأوامر النهاردة، وأمر جديد، ورد على المدير، وتوظيف في قسم.",
  invites: "دعوات: لينك الدعوة بتاعك، وفاضلك كام دعوة، ومين دخل من لينكك.",
  contributions: "مساهمات: اللينك اللي بعته، والمهارة اللي اتقرت منه، وهل اختبارها نجح.",
  tasks: "تذكير ومهام: أظبطلك تذكير بعد شوية أو في وقت معين، وأعمل مهمة ترجع لوحدها كل يوم أو كل أسبوع، وأعرض أو أوقف مهامك.",
};

/** The order the index is shown in: the things he asks for most, first. */
const FAMILY_INDEX_ORDER: ReadonlyArray<string> = [
  "documents",
  "reading",
  "research",
  "media",
  "calendar",
  // Reminders come right after the calendar: it is the same question ("when"), and on 15 Dec she
  // knew about the calendar and not about her own reminders.
  "tasks",
  "gmail",
  "github",
  "drive",
  "writing",
  "study",
  "cv",
  "content",
  "design",
  "site",
  "montage",
  "voice",
  "goals",
  "vault",
  "company",
  "invites",
  "contributions",
];

/**
 * The block the plain-chat prompt carries: what she can do, and how a person asks for it.
 *
 * One line per family and two lines of instruction, so a greeting pays for a few hundred tokens
 * rather than for the catalog. Nothing here claims a skill ran: the block says the work is done by
 * the agent path, and the sentence a person reads when the request needs it is the one that names
 * the words to use.
 */
export function chatSkillsIndex(): string {
  const lines = FAMILY_INDEX_ORDER.map((key) => `- ${FAMILY_SUMMARY[key]}`).join("\n");
  return [
    "قدراتك اللي بتشتغل فعلاً (سطر لكل عائلة، مش قائمة أدوات):",
    lines,
    "لو الطلب واقع في واحدة منها، متقولش «مش قادرة» ولا تطلب منه يغيّر وضع: قولله إيه اللي هتعمله، ولو محتاج تفعّلها قولله يقول الطلب بنفس كلمات الخدمة أو الشيء (زي «شوف مواعيدي بكرة»، «اقرا ملف README في ريبو smsm-ai»، «اعمل ملف نصي فيه ٣ سطور»).",
    "في الوضع ده متقولش إنك عملت أو بعتت أو حفظت حاجة. التنفيذ الحقيقي بيحصل لما الطلب يفتح عائلة من اللي فوق.",
  ].join("\n");
}

/** Everything this module may put in front of the planner. */
export const OFFERED_SKILLS: ReadonlyArray<string> = [...FREE_SKILLS, ...MEDIA_SKILLS, ...FAMILY_SKILLS];

/** The planner tool for one skill, in the shape the loop and the executor both accept. */
export function skillTool(skill: SkillSpec): AgentTool {
  return {
    name: skill.id,
    description: skill.description,
    effect: skill.effect,
    inputSchema: { type: "object", properties: skill.props, required: skill.required, additionalProperties: false },
    requiresApproval: skill.effect === "write",
    available: true,
  };
}

/**
 * The skills worth offering for this message. A file word offers the document builders, a link
 * offers the reader. Anything else offers nothing, so an ordinary question pays for no extra tools.
 */
export function plannerSkillTools(userText: string): AgentTool[] {
  const text = String(userText ?? "");
  if (!text.trim()) return [];
  const wanted = new Set<string>();
  if (FILE_WORDS.test(text)) {
    wanted.add("document.word");
    wanted.add("document.pdf");
  }
  if (SPREADSHEET_WORDS.test(text)) wanted.add("document.excel");
  if (SLIDES_WORDS.test(text)) wanted.add("document.presentation");
  if (URL_PATTERN.test(text)) {
    wanted.add("reading.link_summary");
    if (PDF_LINK.test(text)) wanted.add("reading.pdf_text");
  }
  for (const id of mediaSkillIntents(text)) wanted.add(id);
  const normalized = normalizeArabicText(text).text;
  for (const offer of Object.values(FAMILY_OFFERS)) {
    if (!matchesArabic(offer.intent, text, normalized)) continue;
    for (const id of offer.skills) wanted.add(id);
  }
  const tools: AgentTool[] = [];
  for (const id of wanted) {
    // OFFERED_SKILLS is the allow-list; the registry answers whether the skill is actually runnable
    // here (a skill whose test has not passed is not, and must not be offered).
    if (!OFFERED_SKILLS.includes(id) || !isSkillTool(id)) continue;
    const skill = getSkill(id);
    if (skill) tools.push(skillTool(skill));
  }
  return tools;
}

/**
 * Step labels for the panel. Without these a skill step reads "تنفيذ خطوة الوكيل" and the person
 * cannot tell a Word build from a link read.
 */
export const SKILL_STEP_LABELS: Record<string, string> = {
  ...Object.fromEntries(
    SKILLS.filter((skill) => OFFERED_SKILLS.includes(skill.id)).map((skill) => [skill.id, skill.title]),
  ),
  // The door is a step the person sees in the panel, so it gets a label like every other step
  // instead of "تنفيذ خطوة الوكيل".
  "capability.open": "فتح عيلة المهارات",
};

/** Every free skill the planner may be offered, for tests and for the deploy check. */
export function freeSkillIds(): string[] {
  return FREE_SKILLS.filter((id) => isSkillTool(id));
}

/** Every skill the planner may be offered at all, free and media alike. */
export function offeredSkillIds(): string[] {
  return OFFERED_SKILLS.filter((id) => isSkillTool(id));
}

/**
 * Every skill behind one door, whatever this message's words asked for.
 *
 * The door exists because a word list can only open what it already knows the words for. Once the
 * door is called, the whole family is offered, and the planner chooses inside it. The three families
 * that are not in FAMILY_OFFERS are named here with their own ids, because their tools are decided
 * by the file, link and media predicates rather than by an intent regex.
 */
export function familySkillIds(family: string): string[] {
  const key = String(family ?? "").trim().toLowerCase();
  if (key === "documents") return ["document.word", "document.pdf", "document.excel", "document.presentation"];
  if (key === "reading") return ["reading.link_summary", "reading.pdf_text"];
  if (key === "media") return [...MEDIA_SKILLS];
  const offer = FAMILY_OFFERS[key];
  return offer ? [...offer.skills] : [];
}

/**
 * The family a skill id belongs to, or null.
 *
 * The menu names skills, not families: 92 ids in one enum is what the model sees, and the surface it
 * opens is the family that id lives in. Derived from familySkillIds so there is one table, not two.
 */
export function familyOfSkill(id: string): string | null {
  const key = String(id ?? "").trim().toLowerCase();
  if (!key) return null;
  for (const family of doorFamilyNames()) {
    if (familySkillIds(family).some((entry) => entry.toLowerCase() === key)) return family;
  }
  return null;
}

/** The planner tools behind one door: only the ones this build may actually run. */
export function familySkillTools(family: string): AgentTool[] {
  const tools: AgentTool[] = [];
  for (const id of familySkillIds(family)) {
    if (!OFFERED_SKILLS.includes(id) || !isSkillTool(id)) continue;
    const skill = getSkill(id);
    if (skill) tools.push(skillTool(skill));
  }
  return tools;
}

/** Every family a door can open, in the order the index shows them. */
export function doorFamilyNames(): string[] {
  return [...FAMILY_INDEX_ORDER];
}

/**
 * The families this message's own words opened: the floor.
 *
 * It is the same predicates plannerSkillTools uses, so a family can never be opened by the planner
 * and unknown to the floor. What the floor decides is only this: these families are on the surface,
 * and nothing downstream may take them off it.
 */
/**
 * A sentence that points at a repository, a branch or an owner.
 *
 * When one of these is present the file being talked about lives in that repository, so the document
 * reader is not a second opinion about it - it is a wrong answer waiting to be picked. Offering both
 * is the same mistake as offering web.search for a search inside a repository: two tools that cannot
 * both be right.
 */
const REPO_REFERENCE = /(جيت\s*هاب|جيتهاب|github|ريبو|ريبوزيتوري|repository|\brepo\b|مستودع|مستوضع|برانش|\bbranch\b|حساب\s+(?=[A-Za-z0-9._-]*[A-Za-z])[A-Za-z0-9][A-Za-z0-9._-]{2,})/iu;
/** A verb that asks for a document to be made, which is the one case where both families are wanted. */
const DOCUMENT_CREATION = /(اعمل|أعمل|اعملي|جهّز|جهز|اكتب|اكتبي|انشئ|أنشئ|سوّي|حضّر|حضر|ولّد|طلع)/iu;

export function floorFamilies(text: string): string[] {
  const source = String(text ?? "");
  if (!source.trim()) return [];
  const opened = new Set<string>();
  if (FILE_WORDS.test(source) || SPREADSHEET_WORDS.test(source) || SLIDES_WORDS.test(source)) opened.add("documents");
  if (URL_PATTERN.test(source)) opened.add("reading");
  if (mediaSkillIntents(source).length > 0) opened.add("media");
  const normalized = normalizeArabicText(source).text;
  for (const [key, offer] of Object.entries(FAMILY_OFFERS)) {
    if (matchesArabic(offer.intent, source, normalized)) opened.add(key);
  }
  // One reader, not two: a file named inside a repository is read by the repository's reader.
  if (opened.has("github") && REPO_REFERENCE.test(source) && !DOCUMENT_CREATION.test(source)) opened.delete("documents");
  return FAMILY_INDEX_ORDER.filter((key) => opened.has(key));
}

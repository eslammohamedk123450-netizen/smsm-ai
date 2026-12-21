// Does this message need the tool loop?
//
// The chat is the only surface, so the router decides per message whether a
// request is a question it can answer directly or work that needs a skill, a
// file, a connector or more than one step. This module is that decision, kept
// pure and cheap: no model call, no network, so a greeting still costs exactly
// what it costs today.
//
// It used to err towards the direct path on purpose, and that was the wrong way
// round for this product: a false "direct" is not recoverable by saying "اعمل",
// because the person does not know a mode exists. He asks «ابعتيلي صوت» and the
// bot answers «مش بقدر أبعت تسجيل صوتي من الشات ده» while media.text_to_speech
// sits in the registry, unreachable. A capability nobody can invoke is worse
// than no capability. So the list below names, per family of skills, the words a
// person actually uses for that work, and any one of them is enough to open the
// tool loop.
//
// Two rules keep this honest:
//   - The lexicon is checked against the registry by tool_need.test.ts. A family
//     that has no words here has to be listed in NOT_REACHED_FROM_CHAT with a
//     reason, so a new capability cannot be added without deciding how a person
//     reaches it.
//   - A greeting, an explanation or an opinion still has no capability word in
//     it, so it still answers directly and still costs one call.

import { matchesArabic, normalizeArabicText } from "./arabic_normalize.ts";

const VAULT_TERMS = /(خزنة|خزنتي|خزنة\s*الأسرار|سر\b|أسرار|مفتاح\s*(api|واجهة)?|vault|secret|api[_\s-]?key)/iu;
const FILE_TERMS = /(ملف|مستند|docx|pdf|word|excel|xlsx|pptx|powerpoint|csv|تقرير|عرض\s*تقديمي|report)/iu;
// A pasted link is work: plain chat has no tool that can open it, so a link answered there is
// always a refusal ("I cannot open external links") for something the platform can actually read.
const LINK_TERMS = /https?:\/\/[^\s<>"')\]]+/iu;
// Mail is work even when the sentence has no action verb: "لخص لي آخر خمس إيميلات" asks for the
// contents of a mailbox, and prose cannot read one. Without this the router either sends no tool
// list at all, or sends one and lets a made-up summary stand, because the guard below only fires
// when this function says the turn needed work.
const MAIL_TERMS = /(إيميل|ايميل|إيميلات|ايميلات|جيميل|بريد|بريدي|إنبوكس|انبوكس|inbox|gmail|مرفقات|مرفق|مسودة|مسودات)/iu;
/**
 * A question whose answer lives outside this conversation: a price, a schedule, a score, the
 * weather, the news, who holds an office.
 *
 * This is an entry list, not a decision, and the difference is the whole point of the change it
 * sits in. A word list that decides WHAT to do is what this codebase is removing: it reads a
 * sentence before a model does and acts on the reading. This list decides only WHETHER the tool
 * loop exists for this turn, which is the same question every family in FAMILY_TERMS answers, and
 * the model still chooses the tool from meaning once the loop is open.
 *
 * It is here because plain chat has no tools at all. Without these words «الدولار بكام النهاردة؟»
 * is a chat message, answered from the model's training data, and a price read out of training
 * data is the fabricated number the whole live path exists to prevent. Removing this line does
 * not make the agent smarter; it makes that sentence unreachable.
 *
 * It is deliberately not a FAMILY_TERMS key: that table is checked against the skill registry, one
 * key per family, and this opens no skill. What it opens is web.search.
 */
const LIVE_FACT_TERMS =
  /(بكام|سعر|أسعار|اسعار|السعر|مواعيد|ميعاد|نتيجة|نتائج|أخبار|اخبار|الطقس|الجو|الدولار|اليورو|الجنيه|الذهب|الدهب|بيتكوين|البورصة|الدوري|مباراة|ماتش|درجة\s*الحرارة|توقعات|price|rate|weather|news|score)/iu;

const ACTION_VERBS = /(اعمل|أعمل|اعملي|اعملولي|نفّذ|نفذ|جهّز|جهز|حضّر|حضر|سوّي|سوي|أنشئ|انشئ|أنشأ|صمم|ولّد|ولد|توليد|انتج|أنتج|ركّب|برمج|اكتب\s*لي|طلع\s*لي|هات\s*لي|ابعت\s*لي|create|make|generate|build|draft|prepare|design|produce)/iu;

/**
 * The words a person uses for each family of skills, taken from what the skills
 * actually do rather than from a list of tool names.
 *
 * A word here is a noun the person would only say when he wants that work, or a
 * verb that names it. Words that turn up in ordinary conversation ("بص"، "دور"،
 * "خطة" on its own) are deliberately left out: they would open a tool loop for a
 * question that never needed one.
 */
export const FAMILY_TERMS: Record<string, RegExp> = {
  // media.text_to_speech, media.transcribe, media.image_generate, media.image_edit
  // learning.add_material, learning.ask, learning.answer, learning.progress
  // He says it as a sentence: «عايز أتعلم انجليزي». Spelling variants of the same word are
  // here; other synonyms are not, because a term list that swallows ordinary words routes
  // unrelated messages into a course.
  learning: /(اتعلم|تعلم|كورس|دورة|درس|لغة|انجليزي|إنجليزي|عربي|فرنساوي|learn|course|lesson|language)/iu,
  media:
    /(صوت|صوتك|تسجيل|ريكورد|فويس|voice|نطق|اتكلم(?!\p{L})|صورة|رسمة|ارسم|أرسم|عدّل\s*الصورة|image)/iu,
  // calendar.*
  calendar:
    // «التقويم» is here because the surface's own list has it and this one did not: a sentence that
    // says «عندي إيه في التقويم الأسبوع الجاي» opened the calendar family on the surface while this
    // list said no tool was needed, so the no-tool guard stayed silent and the answer stood.
    /(ميعاد|مواعيد|معادي|موعد|اجتماع|اجتماعات|كالندر|calendar|تقويم|التقويم|أجندة|اجندة|مشغول|فاضي\s*امتى|عندي\s*(إيه|ايه)\s*(بكرة|بكره|النهاردة|النهارده|الأسبوع|الاسبوع|الشهر))/iu,
  // tasks.*
  tasks:
    /(مهمة|مهام|تاسك|تاسكات|فكرّني|فكرني|ذكّرني|ذكرني|افتكرني|remind|task)/iu,
  // goals.*
  goals: /(هدف|أهداف|اهداف|goal)/iu,
  // drive.*
  drive: /(درايف|drive|فولدر|فولدرات|مجلد|مجلدات)/iu,
  // github.*
  github:
    // «المستوضع» is how his voice note spells «المستودع»: without it the message never needed a tool,
    // the turn stayed in plain chat with no GitHub surface, and she answered that the repository names
    // were not reaching her (13 Dec 01:20).
    /(جيت\s*هاب|جيتهاب|github|ريبو|ريبوز|ريبوزيتوري|مستودع|مستوضع|مستودعات|برانش|branch|كوميت|commit|بول\s*ريكوست|pull\s*request|ريليز|حساب\s+(?=[A-Za-z0-9._-]*[A-Za-z])[A-Za-z0-9][A-Za-z0-9._-]{2,})/iu,
  // gmail.* and mail.*
  gmail: MAIL_TERMS,
  mail: MAIL_TERMS,
  // writing.*
  writing:
    /(ترجم|ترجمة|translate|تشكيل|تدقيق|صحّح|صحح|proofread|كفر\s*ليتر|cover\s*letter|بوست|كابشن|caption)/iu,
  // cv.*
  // Written in the form the normaliser produces, so the definite article cannot defeat it:
  // «ظبطلي السيرة الذاتية» matched nothing here until this line was normalised (14 Dec).
  cv: /(سيره\s*ذاتيه|cv|resume|سي\s*في)/iu,
  // reading.*
  reading: /(فاتورة|فواتير|invoice|ocr|استخرج\s*النص|لخص\s*الرابط|لخّص\s*الرابط)/iu,
  // research.*
  research: /(ابحث|بحث\s*لي|دوّر\s*لي|دور\s*لي|ابحثلي|research|قدّلي\s*مصادر)/iu,
  // study.* and courses.*
  // «لخص لي» and «اشرحلي» are the two ways this work is actually asked for, and neither was here: they
  // lived only in the family list the door used to seed, so when that list went the sentence stopped
  // opening the loop and a summary request was answered in prose. Measured on the restored
  // execution_mode_cases_test: «لخص لي الفصل التاني» and «اشرحلي الحتة دي» both went to chat.
  // The bare verb is deliberately not matched: «اشرح الفرق بين TCP وUDP» and «لخص الفاتورة دي» are
  // questions with no work in them, and tool_need.test.ts holds both as direct.
  study: /(مذاكرة|امتحان|فلاش\s*كارد|فلاشكارد|كويز|quiz|كورس|كورسات|درس|دروس|منهج|لخص\s*لي|لخّص\s*لي|تلخيص|اشرحلي|اشرح\s*لي|فسّر\s*لي|بطاقات)/iu,
  courses: /(كورس|كورسات|course|منهج|دورة)/iu,
  // design.*
  design: /(لوجو|logo|إنفوجرافيك|انفوجرافيك|infographic|هوية\s*بصرية|بانر|banner)/iu,
  // documents.* and deck.*
  documents: /(بريزنتيشن|presentation|سلايدات|سلايدز|slides|بوربوينت)/iu,
  deck: /(بريزنتيشن|presentation|سلايدات|سلايدز|slides|بوربوينت)/iu,
  // voice.*
  voice: /(محضر\s*اجتماع|ملخص\s*الاجتماع|ملخص\s*الفويس|نص\s*التسجيل)/iu,
  // montage.*
  montage: /(مونتاج|مونتاجلي|فيديو|ريلز|reels|مشاهد)/iu,
  // site.* and content.*
  site: /(موقع|لاندينج|landing|صفحة\s*هبوط|سايت)/iu,
  content: /(بوست|كابشن|caption|هاشتاج|هاشتاجات|hashtag|كاروسيل|carousel)/iu,
  // device.* and mobile.*
  device: /(جهازي|الجهاز|اللاب|اللابتوب|الكمبيوتر|الويندوز|device)/iu,
  mobile: /(موبايلي|تطبيقي|التطبيق\s*بتاعي|react\s*native|expo)/iu,
  // company.* - the virtual company: a company he owns, its departments, the people
  // who work there, the orders he sends it and the day book it writes back. The words
  // are the ones he uses for the company itself. «قسم» is deliberately absent: it is
  // an oath in ordinary speech («قسم بالله»), and one word that common would open a
  // tool loop for a sentence that never asked for work.
  company:
    /(شركتي|شركة|شركات|الشركة|company|وظّف|وظف|وظّفلي|التوظيف|هيوظف|الأقسام|اقسام)/iu,
  // invites.* - his own invite link, what is left of his allowance, and who came in
  // through it. The words match `isInviteRequest` in `_shared/invite_context.ts`, so the
  // prompt block and the skills open on the same sentence instead of two different ones.
  invites: /(دعو[ةهاتي]|دعوات|invit|referr|مين\s+دخل|كام\s+واحد\s+دخل|who\s+joined)/iu,
  // contributions.* - what he contributed to the product's skills, and what the proof
  // decided. A link on its own already needs a tool (LINK_TERMS), so these words are the
  // ones that ask about the contribution rather than about the link.
  contributions: /(مساهم[ةهاتي]|مساهمات|أساهم|اساهم|ساهم|contribut)/iu,
  // vault.*
  vault: VAULT_TERMS,
  // product.*, ops.*, craft.*, teach.*: reached through the work they produce, never by a
  // noun a person would say. Listed here so the coverage test has an explicit answer for them.
  product: /(مواصفات|spec|roadmap|خارطة\s*طريق)/iu,
  ops: /(شنج\s*ريكوست|change\s*request)/iu,
  craft: /(تنسيق\s*الصفحة|craft)/iu,
  teach: /(مراجعة\s*الدرس)/iu,
};

/**
 * Families that a chat message can never ask for by name, with the reason. The
 * coverage test fails on a family that is in neither list, so adding a capability
 * forces the question "how does a person reach this?" to be answered.
 */
export const NOT_REACHED_FROM_CHAT: Record<string, string> = {
  // Infrastructure tools for his own site, not something a person asks for in a conversation. A DNS
  // change from a chat turn is a change to a live domain with no card, no marker and no rollback -
  // the shape of mistake that cannot be undone. When a DNS change is wanted it goes through the site
  // lane with a numbered publish and a rollback point, like every other change to his domain.
  cloudflare:
    "token_status و list_zones و dns_records أدوات بنية تحتية لموقع صاحبه، مش حاجة شخص بيطلبها في محادثة. وتغيير DNS من رسالة في الشات معناه تغيير على دومين شغال من غير كارت ولا ماركر ولا نقطة رجوع، وده بالظبط شكل الغلطة اللي ما ينفعش تترجع. أي تغيير DNS يمشي من لين الموقع بنشر مرقّم ونقطة رجوع، زي أي تغيير تاني على دومينه.",
  // Two read-only listings of his own projects and organizations. Nothing here writes, and nothing
  // here is a thing a person asks for in a sentence. The family's direction is the reason it stays
  // closed: the moment it grows a schema tool, a chat turn could change a live database with no card,
  // no marker and no rollback, and a dropped column does not come back from a rollback point the way
  // a page does. Suly Studio's database is never touched at all.
  supabase:
    "list_projects و list_organizations مجرد عرض لمشاريعه ومؤسساته على Supabase، مش حاجة شخص بيطلبها في محادثة. والاتجاه اللي العيلة دي بتفتحه أسوأ من كده: أي تغيير في schema قاعدة بيانات من رسالة في الشات من غير كارت ولا ماركر ولا نقطة رجوع، وعمود بيتشال مش بيرجع من نقطة رجوع زي ما الصفحة بترجع، وقاعدة بيانات Suly Studio مش بنلمسها أصلاً. أي تغيير في قاعدة بياناته يمشي من اللين المختص بنشر مرقّم ونقطة رجوع.",
};

/**
 * Work was required this turn: the words asked for it, or the model itself opened a family.
 *
 * The second half is not a second rule. A door call is the model saying, in its own step, that this
 * request needs that family; if it then answers without running anything, the requirement it named
 * is unmet. Keying only on the words misses every phrasing the word lists do not carry - measured on
 * 15 Dec 02:43:53Z, a calendar turn with route `door:["calendar"], floor:[]`: the surface was right,
 * the model opened the calendar, ran no tool, and answered «حساب جوجل كالندر مش مربوط لسه» as if it
 * had looked. The words had not matched, so this guard had nothing to refuse and the sentence shipped.
 */
export function toolWorkRequiredFor(
  message: string,
  doorFamilies: string[] = [],
  options: { documentProvided?: boolean } = {},
): boolean {
  // A file that arrived with the message is the source itself, and no tool produces it. Measured
  // 21 Dec, T4: an invoice came in the message, the writer read it and answered with its total and
  // due date, and the loop - told the turn needed tool work - recorded `rejected_prose_answer` and
  // closed the turn as `no_tool_ran_refusal`. The reply was right, the reviewer approved it, and the
  // row said failure: every monitor reads those rows, so a healthy turn looked broken and a broken
  // one looked the same.
  if (options.documentProvided) return false;
  if (needsToolWork(message)) return true;
  return doorFamilies.length > 0;
}

/** True when the message asks for work a skill, a file or a connector has to do. */
export function needsToolWork(message: string): boolean {
  const text = typeof message === "string" ? message.trim() : "";
  if (!text) return false;
  if (VAULT_TERMS.test(text)) return true;
  if (FILE_TERMS.test(text)) return true;
  if (LINK_TERMS.test(text)) return true;
  if (MAIL_TERMS.test(text)) return true;
  if (LIVE_FACT_TERMS.test(text)) return true;
  if (ACTION_VERBS.test(text)) return true;
  const normalized = normalizeArabicText(text).text;
  for (const terms of Object.values(FAMILY_TERMS)) {
    if (matchesArabic(terms, text, normalized)) return true;
  }
  return false;
}

/**
 * A turn that needed a tool and completed without running one did not do the job.
 *
 * The loop reports "completed" when it has an answer, and a model that skipped the work can still
 * produce a friendly sentence. That sentence must never stand as a result, so the router asks this
 * before it shows anything: completed, tool work was required, and no tool step finished.
 */
/**
 * A sentence that says plainly there is nothing to hand over: no figure, no page, no result.
 *
 * Measured 16 Dec: «مش عارفة السعر النهاردة بالظبط، بيتغيّر على طول» is the honest answer to a price
 * question, and the guard replaced it with "I understood but did not do it".
 */
const honestIgnorance = /(?:مش عارف|مش عارفة|معرفش|مش لاقي|مش لاقية|مش عندي|مش متأكد|مش متأكدة|ما عنديش|مفيش عندي|مش قادر أتأكد)/u;

export function shouldRefuseNoToolCompletion(input: {
  status: string;
  toolStepsCompleted: number;
  toolWorkRequired: boolean;
  /**
   * Tool steps that ran and came back failed.
   *
   * A failed step is not the same as no step. The model saw the failure and answered it, so the
   * answer is its own; replacing it with a sentence about not understanding threw away the only
   * account of what happened. Measured on 14 Dec: the dollar question ran web.search, the call
   * failed, and the person got «مش فاهم طلبك صح» about a question that was perfectly clear.
   * A draft that claims the failed work went through is a separate matter, and guardSearchClaims
   * withholds it because a search that never came back is not evidence.
   */
  toolStepsFailed?: number;
  /**
   * True when the answer itself is the deliverable: a company desk writing its part.
   *
   * The rule below exists because a chat request for work ("اعمليلي بوست") answered in prose is a
   * promise nobody kept. A desk's part is the opposite case: its brief asks it to write the work,
   * and the written text is what the reviewer reads and what the person receives. Measured on
   * 14 Dec: two company orders came back as the refusal sentence although the desk had written its
   * part, because the brief names work ("جهّز") and no tool ran. Only an authenticated internal
   * Brain call can set this, and the claim checks on the reply still run.
   */
  writtenDeliverable?: boolean;
  /**
   * How many evidence rows the turn's own work produced.
   *
   * The guard exists to catch a friendly sentence with no work behind it. On 16 Dec it fired twice on
   * a dollar question whose answer arrived with four source links: the work had happened and left
   * rows, and the guard counted tool steps instead of rows. A row of evidence is work that happened.
   */
  evidenceRowCount?: number;
  /**
   * The answer the turn is about to serve. A turn that honestly says it does not know, with no
   * evidence and no tool step, has answered: the word that made the request look like tool work is
   * not proof that work was possible.
   */
  answer?: string;
}): boolean {
  if (input.writtenDeliverable === true) return false;
  if (Math.max(0, Math.floor(input.evidenceRowCount ?? 0)) > 0) return false;
  const answeredHonestly = honestIgnorance.test(String(input.answer ?? ""));
  if (answeredHonestly) return false;
  return input.status === "completed" && input.toolWorkRequired && input.toolStepsCompleted === 0 &&
    (input.toolStepsFailed ?? 0) === 0;
}


/** What the person reads when that happens: no claim, no apology theatre, and a way forward. */
/**
 * The sentence for a turn that understood the request and did not do it.
 *
 * It used to open with «مش فاهم طلبك صح», which is a false statement about the person's sentence and
 * the same words a genuinely unclear request gets. Measured 15 Dec: «إيه آخر إيميل وصلني» and «احفظ إن
 * الاجتماع يوم التلات الساعة ٥» - both perfectly clear, both answered with "I did not understand you"
 * because no tool ran. Not understanding and not doing are two different facts, and the person is owed
 * the true one.
 */
export const NO_TOOL_WORDS =
  "فهمت طلبك، بس لسه ما نفّذتوش، ومش هقول إني عملته. تحب أجرّبه تاني؟";

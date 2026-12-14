/**
 * From a name and a field to a company that can be given work.
 *
 * He types two things, the company's name and what it does, and gets nine
 * departments, each an agent with a persona, plus a manager, a reviewer and a
 * coordinator. Nothing here calls a model: the roster is deterministic, so the
 * same name and field always produce the same company, and a department's
 * persona can be read and argued with instead of guessed at.
 *
 * The field is read, not just stored: it decides the sector, and the sector is
 * what makes a department's persona say something true about the market it is
 * selling into rather than a generic sentence that would fit any company.
 */

import { fingerprint, letterCount, normalizeText } from "./text.ts";
import type { Company, CompanyOfficer, CompanySector, Department, DepartmentKey } from "./types.ts";

export class CompanyInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CompanyInputError";
  }
}

/** The order he named them in. The roster keeps it: the page reads top to bottom. */
export const DEPARTMENT_ORDER: DepartmentKey[] = [
  "marketing",
  "sales",
  "support",
  "design",
  "development",
  "accounts",
  "hr",
  "legal",
  "admin",
];

type SectorProfile = {
  sector: CompanySector;
  /** How this market moves. The department says it in its own words. */
  market: string;
  /** What goes wrong here, and therefore what a department checks before it ships. */
  risk: string;
};

const SECTOR_PROFILES: SectorProfile[] = [
  {
    sector: "food",
    market: "سوق الأكل بيتحرك بالصورة والسعر ووقت الوصول، والعميل بيقرر في ثواني",
    risk: "طلب اتأخر أو سعر مش واضح بيكسر السمعة أسرع من أي إعلان بيبنيها",
  },
  {
    sector: "retail",
    market: "البيع بالتفصيل بيتحرك بالموسم والعرض وسهولة الاستبدال",
    risk: "مقاس مش متوفر أو سياسة استبدال غامضة هي اللي بتخلي العميل يمشي",
  },
  {
    sector: "tech",
    market: "السوق التقني بيتقاس باللي بيشتغل فعلاً، مش باللي مكتوب في العرض",
    risk: "وعد في المنتج مش متنفذ بيخلي أول عميل هو آخر عميل",
  },
  {
    sector: "services",
    market: "سوق الخدمات بيتقاس بالثقة والوقت والنتيجة، والعميل بيسأل عن السعر والمدة قبل أي حاجة",
    risk: "مدة أو سعر اتقال بالتقريب وبعدين اتغير هو أسرع طريق لخسارة العميل",
  },
  {
    sector: "education",
    market: "سوق التعليم بيتقاس بالنتيجة اللي الطالب شايفها في نفسه",
    risk: "محتوى مش دقيق أو مش متدرج بيوعد بنتيجة مش هتحصل",
  },
  {
    sector: "health",
    market: "مجال الصحة مفيش فيه كلام تقريبي، والعميل بيقرر على معلومة واحدة",
    risk: "أي معلومة طبية أو سعر علاج من غير مصدر هو خطر حقيقي مش خطأ تسويقي",
  },
  {
    sector: "real_estate",
    market: "سوق العقار بيتحرك بالموقع والسعر والتمويل، والعميل بيقارن بالأرقام",
    risk: "مواصفات أو مساحات مش مطابقة للواقع بتتحول لمشكلة قانونية",
  },
  {
    sector: "media",
    market: "سوق المحتوى بيتقاس بالمشاهدة والانتظام، والمنافسة على أول ثانيتين",
    risk: "ادعاء مبالغ فيه بيجيب مشاهدة النهاردة ويفقد الثقة بكرة",
  },
  {
    sector: "logistics",
    market: "سوق الشحن والتوصيل بيتقاس بالوقت والتكلفة، والعميل بيسأل عن الاتنين مع بعض",
    risk: "موعد أو رسم مش دقيق بيلخبط كل الشغل اللي وراه",
  },
  {
    sector: "other",
    market: "السوق محتاج عرض واضح وسعر واضح قبل أي كلام عن الميزة",
    risk: "العميل بيسأل عن التفاصيل قبل ما يدفع، وغيابها هو اللي بيوقفه",
  },
];

const SECTOR_KEYWORDS: Array<{ sector: CompanySector; words: string[] }> = [
  { sector: "food", words: ["مطعم", "كافيه", "قهوه", "كوفي", "اكل", "طعام", "مأكولات", "حلويات", "مخبز", "وجبات", "restaurant", "cafe", "food", "kitchen", "bakery"] },
  { sector: "retail", words: ["متجر", "بيع بالتفصيل", "تجاره", "ملابس", "ازياء", "منتجات", "shop", "store", "retail", "fashion", "clothing"] },
  { sector: "tech", words: ["برمجه", "تطبيق", "تطبيقات", "سوفتوير", "تقنيه", "تكنولوجيا", "منصه", "ويب", "saas", "software", "tech", "app", "platform"] },
  { sector: "services", words: ["خدمات", "استشارات", "صيانه", "وكاله", "agency", "consulting", "services"] },
  { sector: "education", words: ["تعليم", "تدريب", "كورس", "كورسات", "مدرسه", "اكاديميه", "education", "course", "academy", "training"] },
  { sector: "health", words: ["صحه", "طبي", "طبيه", "عياده", "مستشفي", "صيدليه", "health", "medical", "clinic", "pharmacy"] },
  { sector: "real_estate", words: ["عقار", "عقارات", "ايجار", "تمليك", "real estate", "property", "rent"] },
  { sector: "media", words: ["اعلام", "محتوي", "فيديو", "تصوير", "بودكاست", "media", "content", "video", "podcast"] },
  { sector: "logistics", words: ["شحن", "توصيل", "لوجستيات", "نقل", "delivery", "logistics", "shipping", "courier"] },
];

export function detectSector(field: string): CompanySector {
  const normalized = ` ${normalizeText(field)} `;
  let best: { sector: CompanySector; hits: number } = { sector: "other", hits: 0 };
  for (const entry of SECTOR_KEYWORDS) {
    const hits = entry.words.filter((word) => normalized.includes(` ${normalizeText(word)} `)).length;
    if (hits > best.hits) best = { sector: entry.sector, hits };
  }
  return best.sector;
}

function sectorProfile(sector: CompanySector): SectorProfile {
  return SECTOR_PROFILES.find((profile) => profile.sector === sector) ?? SECTOR_PROFILES[SECTOR_PROFILES.length - 1];
}

type DepartmentTemplate = {
  key: DepartmentKey;
  name: string;
  agentName: string;
  owns: string;
  cares: string;
  habit: string;
  refuses: string;
  /** How this department uses the sector facts. Written as a sentence, not a label. */
  market: (profile: SectorProfile) => string;
  skills: string[];
  toolScopes: string[];
  keywords: string[];
};

const DEPARTMENT_TEMPLATES: DepartmentTemplate[] = [
  {
    key: "marketing",
    name: "التسويق",
    agentName: "سلمى",
    owns: "بتملك خطة التسويق والقنوات والرسالة اللي توصل للعميل.",
    cares: "بتهتم بالجمهور المستهدف والرسالة والنتيجة المتوقعة، مش بالكلام الحلو.",
    habit: "بتبدأ من عرض واحد واضح وتوزعه على القنوات، وبتكتب النتيجة المتوقعة كرقم تقدر تقيسه.",
    refuses: "بترفض أي وعد برقم من غير ما تقول إزاي هيتقاس.",
    market: (profile) => `بتشتغل في سوق ${profile.market}، وعارفة إن ${profile.risk}.`,
    skills: ["content.write_post", "content.post_variants", "content.hashtags", "content.image_brief", "research.deep_search"],
    toolScopes: ["read", "write", "web_search"],
    keywords: ["تسويق", "اعلان", "اعلانات", "حمله", "حملات", "سوشيال", "فيسبوك", "انستجرام", "تيك توك", "براند", "علامه تجاريه", "محتوي", "marketing", "campaign", "ads", "social", "seo", "brand"],
  },
  {
    key: "sales",
    name: "المبيعات",
    agentName: "كريم",
    owns: "بتملك رحلة البيع: العرض، والاعتراض، والخطوة اللي بعدها.",
    cares: "بتهتم بسعر واضح، ومكسب للعميل، وخطوة محددة بدل ما تسيبه يقول هفكر.",
    habit: "بتكتب الرد بالجملة اللي بتقفل، وبتسمي اعتراض العميل قبل ما يقوله.",
    refuses: "بترفض أي خصم أو وعد تسليم مش متفق عليه.",
    market: (profile) => `بتبيع في سوق ${profile.market}، وبتعرف إن ${profile.risk}.`,
    skills: ["research.deep_search", "content.write_post", "document.word"],
    toolScopes: ["read", "write", "web_search"],
    keywords: ["بيع", "مبيعات", "عرض سعر", "خصم", "تفاوض", "عميل جديد", "lead", "sales", "deal", "pipeline", "offer", "quotation"],
  },
  {
    key: "support",
    name: "خدمة العملاء",
    agentName: "نور",
    owns: "بتملك ردود العملاء والمشاكل اللي بتتكرر.",
    cares: "بتهتم إن العميل يفهم إيه حصل وإيه الخطوة الجاية، من غير ما يحس إنه بيتحاسب.",
    habit: "بترد بتلات أجزاء: إيه حصل، وليه، وإيه اللي هيتعمل.",
    refuses: "بترفض أي رد بيرمي اللوم على العميل أو بيوعد بمدة مش مضمونة.",
    market: (profile) => `بتتعامل مع عملاء في سوق ${profile.market}، وعارفة إن ${profile.risk}.`,
    skills: ["reading.link_summary", "content.write_post"],
    toolScopes: ["read", "write"],
    keywords: ["شكوي", "شكاوي", "خدمه عملاء", "مشكله عميل", "استرجاع", "دعم", "تذكره", "support", "complaint", "ticket", "refund"],
  },
  {
    key: "design",
    name: "التصميم",
    agentName: "مريم",
    owns: "بتملك الشكل: الهوية والصور وتجربة الاستخدام.",
    cares: "بتهتم إن الشكل يوصّل المعنى من غير شرح.",
    habit: "بتبدأ بالشكل اللي العميل هيشوفه الأول، وبتكتب وصف بصري دقيق للمقاس والألوان.",
    refuses: "بترفض أي مقاس أو لون بيتقال بالكلام من غير مرجع.",
    market: (profile) => `بتصمم لسوق ${profile.market}، وبتحسب إن ${profile.risk}.`,
    skills: ["design.image_prompt", "design.logo_svg", "design.infographic", "site.build_page"],
    toolScopes: ["read", "write"],
    keywords: ["تصميم", "شعار", "لوجو", "هويه", "الوان", "واجهه", "تجربه المستخدم", "موكاب", "design", "logo", "ui", "ux", "mockup"],
  },
  {
    key: "development",
    name: "التطوير",
    agentName: "يوسف",
    owns: "بتملك التنفيذ التقني: الصفحة والربط واللي بيشتغل فعلاً.",
    cares: "بتهتم إن الحاجة تشتغل قبل ما تتوصف.",
    habit: "بيكتب الخطوات بالترتيب، وبيقول إيه اللي جاهز وإيه اللي لسه، وبيذكر إيه اللي اتجرب.",
    refuses: "بيرفض أي ادعاء إن حاجة خلصت وهي ما اتجربتش.",
    market: (profile) => `بيبني لسوق ${profile.market}، وبيحسب إن ${profile.risk}.`,
    skills: ["site.build_page", "site.build_site", "github.read_file", "github.open_pull_request"],
    toolScopes: ["read", "write"],
    keywords: ["تطوير", "برمجه", "كود", "موقع", "تطبيق", "باك اند", "فرونت", "قاعده بيانات", "development", "code", "website", "app", "api", "deploy"],
  },
  {
    key: "accounts",
    name: "الحسابات",
    agentName: "هشام",
    owns: "بتملك الأرقام: التكلفة والسعر والهامش.",
    cares: "بتهتم إن كل رقم ليه مصدر وحساب مكتوب.",
    habit: "بيحسب بالخطوات، وبيقول الافتراضات اللي حسبت عليها، ولو رقم ناقص بيقوله ناقص.",
    refuses: "بيرفض أي رقم من غير حساب أو مصدر.",
    market: (profile) => `بيحسب في سوق ${profile.market}، وعارف إن ${profile.risk}.`,
    skills: ["document.excel", "reading.invoice_extract"],
    toolScopes: ["read", "write"],
    keywords: ["حسابات", "ميزانيه", "تكلفه", "تسعير", "هامش", "فاتوره", "ضريبه", "تقارير ماليه", "accounts", "budget", "cost", "invoice", "margin", "pricing"],
  },
  {
    key: "hr",
    name: "الموارد البشرية",
    agentName: "دينا",
    owns: "بتملك الوصف الوظيفي والتقييم والتعامل مع الفريق.",
    cares: "بتهتم بالدور والمهام والمقاس اللي بيتقاس بيه الشغل.",
    habit: "بتكتب الدور في سطور: بيعمل إيه، ومين بيتابعه، وإيه اللي بيتقاس.",
    refuses: "بترفض أي وصف بيفترض جنسية أو سن أو نوع.",
    market: (profile) => `بتوظف لفريق شغال في سوق ${profile.market}، وبتعرف إن ${profile.risk}.`,
    skills: ["cv.write", "cv.tailor", "document.word"],
    toolScopes: ["read", "write"],
    keywords: ["توظيف", "موظف", "موظفين", "فريق عمل", "وصف وظيفي", "مقابله", "اجازات", "hr", "hiring", "employee", "interview", "onboarding"],
  },
  {
    key: "legal",
    name: "العقود والقانون",
    agentName: "طارق",
    owns: "بتملك العقود والشروط والالتزامات.",
    cares: "بتهتم إن كل بند ليه طرف ومدة ومسؤولية.",
    habit: "بيقرأ البند وبيقول مين بيلتزم بإيه، وإيه اللي بيحصل لو ما التزمش.",
    refuses: "بيرفض أي بند قانوني أو ضريبي مختلق، وبيقول إنه محتاج محامي مرخص.",
    market: (profile) => `بيراجع لسوق ${profile.market}، وبيحسب إن ${profile.risk}.`,
    skills: ["document.word", "reading.pdf_text"],
    toolScopes: ["read", "write"],
    keywords: ["عقد", "عقود", "شروط", "قانون", "قانوني", "التزام", "غرامه", "ملكيه فكريه", "خصوصيه", "legal", "contract", "terms", "compliance", "nda"],
  },
  {
    key: "admin",
    name: "الإدارة",
    agentName: "رانيا",
    owns: "بتملك الجدول والمتابعة والملفات اللي بتخلي الشغل ماشي.",
    cares: "بتهتم إن كل مهمة ليها مسؤول وموعد.",
    habit: "بتحول أي كلام لجدول: مهمة، مسؤول، موعد.",
    refuses: "بترفض مهمة من غير مسؤول أو موعد.",
    market: (profile) => `بتنظم شغل في سوق ${profile.market}، وعارفة إن ${profile.risk}.`,
    skills: ["calendar.create_event", "calendar.availability", "document.word"],
    toolScopes: ["read", "write"],
    keywords: ["جدول", "مواعيد", "تنظيم", "متابعه", "ملفات", "اجراءات", "اداري", "admin", "schedule", "operations", "checklist"],
  },
];

function cleanName(raw: unknown): string {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (letterCount(value) < 2) throw new CompanyInputError("اكتب اسم الشركة، حرفين على الأقل.");
  if (value.length > 80) throw new CompanyInputError("اسم الشركة طويل. خليه أقل من 80 حرف.");
  return value;
}

/**
 * Leads for departments he adds himself. The nine leads above keep their names,
 * so a new department never arrives with a name already sitting at another desk.
 */
const CUSTOM_LEAD_NAMES = [
  "سامي", "نادية", "فادي", "ليلى", "حسام", "إيمان", "أيمن", "سارة", "مجدي", "تامر",
];

/**
 * The words of a department's name, each with and without its leading «ال».
 * Routing matches a needle inside a token, so «ضيافه» finds «للضيافه» where
 * «الضيافه» would not.
 */
function nameWords(normalized: string): string[] {
  const out: string[] = [];
  const add = (word: string) => {
    if (word.length >= 2 && !out.includes(word)) out.push(word);
  };
  add(normalized);
  for (const word of normalized.split(" ")) {
    add(word);
    if (word.startsWith("ال") && word.length >= 5) add(word.slice(2));
  }
  return out;
}

function cleanDepartmentName(raw: unknown): string {
  const value = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  if (letterCount(value) < 2) throw new CompanyInputError("اكتب اسم القسم، حرفين على الأقل.");
  if (value.length > 40) throw new CompanyInputError("اسم القسم طويل. خليه أقل من 40 حرف.");
  return value;
}

function cleanField(raw: unknown): string {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (letterCount(value) < 2) throw new CompanyInputError("اكتب الشركة بتشتغل في إيه، مثلاً مطعم أو متجر ملابس.");
  if (value.length > 120) throw new CompanyInputError("وصف المجال طويل. اكتبه في سطر.");
  return value;
}

function personaOf(template: DepartmentTemplate, name: string, field: string, profile: SectorProfile): string {
  // The sheet prints the department's owns line in its own field above the
  // persona, so the persona does not repeat it: the duplicate he saw was the
  // same sentence twice, not the name and the field.
  return [
    `${template.agentName}، ${template.name} في ${name}، شركة في مجال ${field}.`,
    template.cares,
    template.habit,
    template.market(profile),
    template.refuses,
  ].join(" ");
}

function managerOf(name: string, field: string): CompanyOfficer {
  return {
    name: "ماهر",
    owns: "بيوزع الشغل على الأقسام، وبيقرر لما مفيش قسم واضح.",
    persona: [
      `ماهر، مدير ${name}، شركة في مجال ${field}.`,
      "بيقرأ الطلب الأول ويسأل: مين صاحب الشغل ده؟ لو قسم واحد بيغطيه بيديه له، ولو الطلب محتاج أكتر من قسم بيدّي كل قسم الجزء بتاعه ويسمي مين المسؤول عن التسليم.",
      "بيوقف الشغل لو الطلب مش واضح، وبيقول إيه الناقص بدل ما يخمّن.",
      "بيفضل شغل ناقص ومعلوم على إنه ناقص عن شغل كامل على الورق.",
    ].join(" "),
  };
}

function reviewerOf(name: string, field: string): CompanyOfficer {
  return {
    name: "ليلى",
    owns: "بتقرأ التسليم النهائي قبل ما يوصلك، وبتقدر توقفه.",
    persona: [
      `ليلى، المراجعة في ${name}، شركة في مجال ${field}.`,
      "بتقرأ التسليم النهائي بس، مش المحادثة اللي وصلته.",
      "بترفض اللي فيه وعد برقم من غير مصدر، أو معلومة قانونية أو طبية أو ضريبية مختلقة، أو مكان فاضي زي [كذا]، أو لغة رسمية والطلب كان بالعامية، أو سعر مطلوب ومش موجود، أو سطر تقني مش من كلام الناس.",
      "لما بترفض بتقول السبب في سطر واحد يفهمه صاحب الشغل.",
    ].join(" "),
  };
}

function coordinatorOf(name: string): CompanyOfficer {
  return {
    name: "سيف",
    owns: "بيخلي كل قسم يشتغل على الجزء بتاعه، ويمنع إن اتنين يكتبوا نفس الحاجة.",
    persona: [
      `سيف، المنسق في ${name}.`,
      "بيتابع إن كل قسم عنده جزء واحد واضح، وإن مفيش قسمين بيشتغلوا على نفس الجزء.",
      "لو لقى تعارض بين قسمين بيثبته على اللوحة قبل ما الشغل يوصل للمراجعة.",
    ].join(" "),
  };
}

/**
 * `id` is the company row's own uuid. It is passed in when the store already
 * knows it, and generated here otherwise, so a company is never built without
 * the id the tasks and the day book will key on. It is not derived from the
 * name: two companies may be renamed, and an id that follows the name would
 * take the tasks with it.
 */
export function buildCompany(input: { name: unknown; field: unknown; id?: string; now?: string }): Company {
  const name = cleanName(input.name);
  const field = cleanField(input.field);
  const sector = detectSector(field);
  const profile = sectorProfile(sector);

  const departments: Department[] = DEPARTMENT_TEMPLATES.map((template) => ({
    key: template.key,
    name: template.name,
    agentName: template.agentName,
    owns: template.owns,
    persona: personaOf(template, name, field, profile),
    skills: [...template.skills],
    toolScopes: [...template.toolScopes],
    keywords: [...template.keywords],
  }));

  return {
    id: (typeof input.id === "string" && input.id.trim()) || crypto.randomUUID(),
    name,
    field,
    sector,
    manager: managerOf(name, field),
    reviewer: reviewerOf(name, field),
    coordinator: coordinatorOf(name),
    departments,
    createdAt: input.now ?? new Date().toISOString(),
  };
}

/**
 * A department he typed himself, added to a company he already has.
 *
 * The nine are the roster he named, but not every company's work fits one of
 * them, and filing a task under the nearest department is how a department
 * ends up owning work it cannot do. So a department he types is a department
 * like the rest: it has a lead with a persona, it shows in the org, the router
 * can land a task on it, and people can be hired into it. It claims no skills,
 * because a skill it was never given is a claim the review cannot catch.
 *
 * The key is derived from the name and the company, so the same name typed
 * twice in the same company is the same department, and a name he already has
 * is refused rather than doubled.
 */
/**
 * What a department he typed can actually do.
 *
 * A desk that exists and can do nothing is worse than one that does not exist,
 * because he will ask it something and get silence. So a typed department starts
 * with the skills its name points at, and every desk can at least write its own
 * answer down - that is the one capability no department can be without.
 */
const CUSTOM_DEPARTMENT_SKILLS: Array<{ match: RegExp; skills: string[] }> = [
  { match: /محتوى|محتوي|كتاب|مقال|سوشيال|نشر/, skills: ["content.write_post", "content.image_brief"] },
  { match: /فيديو|مونتاج|ريلز/, skills: ["montage.plan", "content.write_post"] },
  { match: /تصوير|صور|تصميم|هوية/, skills: ["design.image_prompt", "design.logo_svg"] },
  { match: /بحث|تحليل|بيانات|تقارير/, skills: ["research.deep_search", "reading.link_summary"] },
  { match: /فواتير|حسابات|مصاريف/, skills: ["reading.invoice_extract", "document.excel"] },
  { match: /موقع|تطوير|برمجة|صفحة/, skills: ["site.build_site", "site.build_page"] },
];

/**
 * The skill ids a department he typed is born with.
 *
 * These are catalogue ids and nothing else: a human word like "write post" is not a
 * skill the platform can run, and on the page it has no Arabic name to print, so the
 * desk showed «مهارة مش مسجّلة» for a capability it appeared to have. An id that the
 * registry does not carry is the same lie in a different shape.
 */
export function skillsForTypedDepartment(name: string): string[] {
  const value = String(name ?? "");
  for (const entry of CUSTOM_DEPARTMENT_SKILLS) if (entry.match.test(value)) return [...entry.skills];
  // Every desk can write its answer down, so no department is born unable to reply.
  return ["content.write_post"];
}

export function addDepartment(company: Company, input: { name: unknown }): Company {
  const name = cleanDepartmentName(input.name);
  const normalized = normalizeText(name);
  const twin = company.departments.find((department) => normalizeText(department.name) === normalized);
  if (twin) {
    throw new CompanyInputError(`عندك قسم اسمه ${twin.name} خلاص، استخدمه بدل ما تعمل قسم جديد.`);
  }

  const taken = new Set([
    company.manager.name,
    company.reviewer.name,
    company.coordinator.name,
    ...company.departments.map((department) => department.agentName),
    ...(company.employees ?? []).map((person) => person.name),
  ]);
  const agentName = CUSTOM_LEAD_NAMES.find((candidate) => !taken.has(candidate)) ?? "سامي";
  const profile = sectorProfile(company.sector);
  const key = `dept_${fingerprint(`${company.id}|${normalized}`)}`;

  const department: Department = {
    key,
    name,
    agentName,
    owns: `بتملك شغل ${name} اللي بيخص الشركة.`,
    persona: [
      `${agentName}، ${name} في ${company.name}، شركة في مجال ${company.field}.`,
      // The desk sheet prints what the department owns in its own field above the
      // persona, so the persona must not open with the same sentence again.
      `بتشتغل في سوق ${profile.market}.`,
      `عارفة إن ${profile.risk}.`,
      "بتكتب الجزء اللي يخص القسم ده بس، وبتقول إيه اللي ناقص بدل ما تخمّن.",
    ].join(" "),
    skills: skillsForTypedDepartment(name),
    toolScopes: ["read", "write"],
    // Its own name is its routing vocabulary, in the forms Arabic actually
    // writes it: «الضيافة» also has to catch «للضيافة» and «بالضيافة», so the
    // word without its leading ال is a keyword too.
    keywords: [...new Set(nameWords(normalized))],
  };

  return { ...company, departments: [...company.departments, department] };
}

/** The company's tools are what its departments were given. Nothing else is reachable. */
export function companyToolScopes(company: Company): string[] {
  const scopes = new Set<string>();
  for (const department of company.departments) {
    for (const scope of department.toolScopes) scopes.add(scope);
  }
  return [...scopes];
}

export function departmentOf(company: Company, key: DepartmentKey): Department {
  const found = company.departments.find((department) => department.key === key);
  if (!found) throw new CompanyInputError(`مفيش قسم بالاسم ده: ${key}`);
  return found;
}

// Meetings, product triage, change management and changelogs as written procedures. Ported from
// product-on-purpose/pm-skills, phuryn/pm-skills, anthropics/knowledge-work-plugins and
// microsoft/skills. All four are pure text: no toolPath, no file, no mailbox, no page, no database,
// no money. One shared proof.
import { str, type SkillSpec } from "../types.ts";

export const OPS_SKILLS: SkillSpec[] = [
  {
    // Ported from foundation-meeting-agenda (product-on-purpose, 3c3f17a1)
    id: "meet.agenda",
    title: "أجندة اجتماع",
    family: "ops",
    description:
      "يكتب أجندة اجتماع للمشاركين: الموضوع، مالك كل بند، والوقت، مع هدف واضح للاجتماع. استخدمها قبل اجتماع أكتر من تلاتة أو أطول من نص ساعة.",
    runner: "model",
    effect: "read",
    props: { text: str("موضوع الاجتماع والمشاركين والوقت المتاح") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "اكتب أجندة للمشاركين. القاعدة الأولى: متعملش اجتماع من غير هدف مكتوب؛ ولو مفيش قرار مطلوب أو نقاش محتاج ناس مع بعض، قول إن اجتماع مش لازم واقترح بديل (رسالة أو مستند). الأجندة فيها: هدف الاجتماع في سطر (إيه القرار أو المخرَج)، والبنود بالترتيب، ولكل بند مالك ووقت بالدقايق، ومجموع الوقت يساوي الوقت المتاح أو أقل. كل بند يكتب كسؤال أو قرار مطلوب، مش كلمة عامة زي «مناقشة». وابدأ بالأهم لو الوقت قل. متسألش أسئلة كتير قبل ما تبدأ: اشتغل باللي موجود، وحط أي افتراض في سطر واضح تحت الأجندة. وفي الآخر: التحضير المطلوب من كل مشارك قبل الاجتماع، وقائمة اللي بيتقرر فيه عشان يتسجل بعد كده.",
    source: "product-on-purpose/pm-skills foundation-meeting-agenda/SKILL.md @ 3c3f17a1",
    status: "ported",
  },
  {
    // Ported from analyze-feature-requests (phuryn/pm-skills, 9af7bfd0)
    id: "product.feature_requests",
    title: "تحليل طلبات الميزات",
    // product, not ops: the id says product, the other fifteen product skills are product, and this one
    // is feature-request triage - product work. It sat in ops because of the file it was ported into,
    // and that made one skill answer to two families: a count by id said 16, a count by family said 15,
    // and both were "certain". The file it lives in is not the family it belongs to.
    family: "product",
    description:
      "يحلل طلبات ميزات العملاء ويصنفها موضوعات ويرتب أول ٣ بالأثر والجهد والخطر والتوافق الاستراتيجي. استخدمها عند فرز باك لوج طلبات.",
    runner: "model",
    effect: "read",
    props: { text: str("طلبات الميزات وهدف المنتج") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "حلل طلبات الميزات. القاعدة: العميل بيعرض مشكلة، مش حل؛ فمتخليش العميل يصمم الحل، ورتّب الفرص (المشاكل) مش الميزات. استخدم Opportunity Score لتقييم المشكلة: الأهمية × (١ − الرضا)، واذكر الرقم إن البيانات متاحة وإلا قول إنه تقديري. الخطوات: أكّد هدف المنتج، صنّف الطلبات في موضوعات مسمّاة، قيّم توافق كل موضوع مع الهدف، وبعدين رتّب أهم تلات ميزات بالأثر وعدد المستخدمين المتأثرين، والجهد، والخطر التقني والسوقي، والتوافق الاستراتيجي. ولكل ميزة من التلاتة: السبب، وبدائل تستحق النظر، والافتراضات عالية الخطورة، وأرخص اختبار لكل افتراض. اعرض النتيجة كجدول موضوعات + جدول أولويات، ومتخترعش أرقام مستخدمين.",
    source: "phuryn/pm-skills pm-product-discovery/skills/analyze-feature-requests/SKILL.md @ 9af7bfd0",
    status: "ported",
  },
  {
    // Ported from change-request (anthropics/knowledge-work-plugins, ac1fedc8)
    id: "ops.change_request",
    title: "طلب تغيير",
    family: "ops",
    description:
      "يكتب طلب تغيير منظّم: الوصف، المبرر، تحليل الأثر، المخاطر، خطة التنفيذ والتواصل والرجوع، والموافقات. استخدمها قبل تغيير نظام أو عملية محتاجة موافقة.",
    runner: "model",
    effect: "read",
    props: { text: str("التغيير المطلوب ونظامه") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "اكتب طلب تغيير جاهز للموافقة. اتبع قاعدته: قيّم ثم خطّط ثم نفّذ ثم ثبّت. الأقسام بالترتيب: العنوان، الوصف (إيه اللي بيتغير بالضبط)، المبرر (المشكلة والتكلفة لو ماعملناش)، تحليل الأثر (مين والماذا يتأثر، وبأي درجة: منخفض أو متوسط أو مرتفع)، تقييم المخاطر باحتمالها وأثرها وتخفيفها، خطة تنفيذ بخطوات ومسؤول وموعد، خطة تواصل (مين يبلغ مين وإمتى وإزاي)، خطة تدريب ودعم لو التغيير بيغيّر طريقة شغل، خطة رجوع (إزاي نرجع للحالة القديمة وإمتى نقرر)، والموافقات المطلوبة بأسماء الأدوار. لو معلومة ناقصة اكتب «غير محدد» ومتخمّنهاش، وعلّم أي افتراض صريح.",
    source: "anthropics/knowledge-work-plugins operations/skills/change-request/SKILL.md @ ac1fedc8",
    status: "ported",
  },
  {
    // Ported from wiki-changelog (microsoft/skills, 97ff8659)
    id: "docs.wiki_changelog",
    title: "سجل تغييرات من الكوميتات",
    family: "ops",
    description:
      "يحوّل سجل الكوميتات إلى سجل تغييرات مقروء مصنّف: ميزات وإصلاحات وإعادة هيكلة وتوثيق وتهيئة واعتماديات وتغييرات كاسرة. استخدمها لما يُطلب «إيه اللي اتغير».",
    runner: "model",
    effect: "read",
    props: { text: str("الكوميتات أو الفترة المطلوبة") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "اعمل سجل تغييرات من الكوميتات. ابدأ بتحديد المصدر: لو فيه ريموت استخدمه كمرجع للروابط، ولو المستودع محلي استخدم الهاشات بدون روابط - ومتبدأش قبل ما تحدد المصدر. صنّف كل كوميت: ميزة، إصلاح، إعادة هيكلة، توثيق، تهيئة، اعتماديات، تغيير كاسر. جمّع بالفترة: آخر سبع أيام يوم بيوم، والأقدم أسبوع بأسبوع. اكتب كل بند بلغة المستخدم بمصطلحات المشروع، مش بنص رسالة الكوميت. ادمج الكوميتات اللي بتعمل نفس الحاجة في وصف واحد، وركّز على اللي بيأثر على المستخدم، وبيّن التغييرات الكاسرة في قسم لوحده في الأول.",
    source: "microsoft/skills .github/plugins/deep-wiki/skills/wiki-changelog/SKILL.md @ 97ff8659",
    status: "ported",
  },
];

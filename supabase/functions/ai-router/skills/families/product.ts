// Product, marketing and ops work as written procedures, ported from the upstream
// knowledge-work-plugins, pm-skills and document-studio skills. Every one of them is pure text: no
// toolPath, no file, no mailbox, no page, no database, no money. They land under one shared proof
// per the standing rule for text-only skills; anything here that later grows a side effect moves
// out of this file and gets its own failing-then-passing test.
import { str, type SkillSpec } from "../types.ts";

export const PRODUCT_SKILLS: SkillSpec[] = [
  {
    // Ported from write-spec: problem, non-goals, success criteria, acceptance criteria.
    id: "product.write_spec",
    title: "مواصفة منتج",
    family: "product",
    description:
      "يحوّل فكرة أو مشكلة إلى مواصفة منتج (PRD): الهدف، غير الأهداف، معايير النجاح، معايير القبول، والمراحل. استخدمها عندما يطلب المستخدم مواصفة أو PRD أو توثيق فكرة.",
    runner: "model",
    effect: "read",
    props: { text: str("الفكرة أو المشكلة أو طلب المستخدم المطلوب تحويله لمواصفة") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "اكتب مواصفة منتج من الفكرة المطلوبة. الأقسام بالترتيب: المشكلة (لمين وبإيه أثر)، الهدف، غير الأهداف صريحة، معايير النجاح بأرقام، معايير القبول كسلوك قابل للاختبار، الحل المقترح في نقاط، المخاطر والافتراضات، والمراحل لو الطلب كبير. لو الفكرة مبهمة اسأل سؤال واحد قبل ما تكتب، ومتخترعش أرقام أو مستخدمين أو منافسين من عندك. المواصفة تكتب لمهندس ينفّذ: كل جملة لازم تكون قابلة للتنفيذ أو للاختبار.",
    source: "anthropics/knowledge-work-plugins write-spec/SKILL.md",
    status: "ported",
  },
  {
    // Ported from sprint-planning: real capacity, P0 first, carryover named.
    id: "product.sprint_plan",
    title: "خطة سبرنت",
    family: "product",
    description:
      "يخطط سبرنت: نطاق العمل، السعة المتاحة، الهدف، والفائض من السبرنت اللي فات. استخدمها عند بداية سبرنت أو عند توزيع شغل على فريق.",
    runner: "model",
    effect: "read",
    props: { text: str("الشغل المتاح، حجم الفريق، والمدة") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "خطط السبرنت المطلوب. احسب السعة الحقيقية: أيام العمل ناقص الإجازات والاجتماعات، وقدرة كل شخص على التنفيذ مش على الحضور. رتّب الأعمال: P0 اللي لازم يخلص، ثم ما يمكن تأجيله، ثم الفائض من السبرنت السابق واذكره صريح. اكتب هدف السبرنت في جملة واحدة قابلة للقياس، وقائمة المهام بمالك ومدة تقديرية، وما لن يدخل السبرنت وليه. لو الأرقام ناقصة اطلبها، ومتخترعش أسماء أو سعات.",
    source: "anthropics/knowledge-work-plugins sprint-planning/SKILL.md",
    status: "ported",
  },
  {
    // Ported from stakeholder-update: periodic, launch or risk; audience sets length.
    id: "product.stakeholder_update",
    title: "تحديث أصحاب المصلحة",
    family: "product",
    description:
      "يكتب تحديث حالة لجمهور محدد (إدارة، هندسة، عميل) بالطول والنبرة المناسبين. استخدمها عند طلب تحديث أسبوعي أو إعلان إطلاق أو تصعيد خطر.",
    runner: "model",
    effect: "read",
    props: { text: str("الحالة والتقدم والجمهور المطلوب") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "اكتب تحديث الحالة المطلوب. ابدأ بالنوع: تحديث دوري، إعلان إطلاق، أو تصعيد خطر. الجمهور يحدد الطول والعمق: الإدارة عايزة القرار والأثر في نص صفحة، الهندسة عايزة التفاصيل والاعتماديات، والعميل عايز الفايدة بدون مصطلحات داخلية. الهيكل: الخلاصة أولاً، بعدين التقدم مقابل الخطة، بعدين المخاطر والعراقيل ومعاها مين بيملكها، بعدين المطلوب من القارئ. متحاولش تجمّل الصورة: لو فيه تأخير قوله بالسبب والأثر.",
    source: "anthropics/knowledge-work-plugins stakeholder-update/SKILL.md",
    status: "ported",
  },
  {
    // Ported from brand-review: tone, banned terms, unsupported claims, before/after fix.
    id: "product.brand_review",
    title: "مراجعة نبرة العلامة",
    family: "product",
    description:
      "يراجع نصاً تسويقياً مقابل نبرة العلامة والمصطلحات المعتمدة، ويعلّم الانحرافات بدرجة خطورتها مع تصحيح قبل/بعد. استخدمها قبل نشر أي نص.",
    runner: "model",
    effect: "read",
    props: { text: str("النص المطلوب مراجعته ومعايير العلامة إن وجدت") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "راجع النص مقابل نبرة العلامة. افحص: اتساق النبرة، المصطلحات المعتمدة (وكل مصطلح بديل استُخدم)، الادعاءات غير المدعومة، الإشارات القانونية الناقصة، والوضوح. لكل ملاحظة: المقطع، الخطورة (عالية أو متوسطة أو منخفضة)، والتصحيح قبل/بعد في سطر. لو معايير العلامة مش موجودة، استنتج النبرة من النص نفسه وقول إن ده استنتاج، ومتخترعش قواعد علامة.",
    source: "anthropics/knowledge-work-plugins brand-review/SKILL.md",
    status: "ported",
  },
  {
    // Ported from summarize-meeting: decisions, points, action items with owner and due date.
    id: "product.summarize_meeting",
    title: "ملخص اجتماع",
    family: "product",
    description:
      "يحوّل نص اجتماع أو تفريغ إلى ملخص منظم: التاريخ والحاضرون والموضوع والقرارات والنقاط والمهام بمالكها. استخدمها عند طلب محضر أو ملخص اجتماع.",
    runner: "model",
    effect: "read",
    props: { text: str("تفريغ الاجتماع أو ملاحظاته") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "لخّص الاجتماع المطلوب. الأقسام: التاريخ والحاضرون (لو مذكورين)، الموضوع في سطر، القرارات كقائمة، أهم النقاط، والمهام في جدول (المهمة / المسؤول / الموعد) بما ورد فقط. متحطش رأي ولا استنتاج مش موجود في النص، ولو حاجة ناقصة زي المسؤول أو الموعد اكتب «غير محدد» بدل ما تخمّن. خلّي الملخص قصير: صفحة واحدة كحد أقصى. "+
      "ولو المطلوب أكتر من اجتماع، ادمج الاجتماعات المتكررة في ملخص واحد: القرارات اللي ثبتت، واللي اتغير بين اجتماع واجتماع، "+
      "والمهام اللي لسه مفتوحة من اللي فات، واللي اتقفلت، وكل بند بتاريخه عشان الترتيب الزمني يبان.",
    source: "phuryn/pm-skills summarize-meeting/SKILL.md",
    status: "ported",
  },
  {
    // Ported from roadmap-update: now/next/later, and what moves to make room.
    id: "product.roadmap",
    title: "خطة طريق المنتج",
    family: "product",
    description:
      "يحدّث أو يبني خطة طريق (الآن/بعد كده/لاحقاً) ويعيد ترتيب الأولويات لما يتغير شيء. استخدمها عند إضافة مبادرة أو تأجيل أو تغيير أولوية.",
    runner: "model",
    effect: "read",
    props: { text: str("الخطة الحالية أو المبادرات المطلوب ترتيبها") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "حدّث خطة الطريق المطلوبة. اعرضها الآن/بعد كده/لاحقاً، وكل بند فيه: المشكلة اللي بيحلها، الأثر المتوقع، والاعتماديات. لو دخل بند جديد، قول إيه اللي بيتحرك أو بيتأجل عشان ياخد مكانه، لأن مفيش سعة زيادة. لو فيه تأخير، اذكر السبب (اعتمادية أو سعة أو قرار) والأثر على البنود التانية. متخترعش تواريخ.",
    source: "anthropics/knowledge-work-plugins roadmap-update/SKILL.md",
    status: "ported",
  },
  {
    // Ported from metrics-review: trend vs target, cause per move, three actions.
    id: "product.metrics_review",
    title: "مراجعة مؤشرات",
    family: "product",
    description:
      "يراجع مؤشرات المنتج: الاتجاه، المقارنة بالمستهدف، وسبب أي طفرة أو هبوط، ويخرج بأفعال مقترحة. استخدمها في مراجعة أسبوعية أو شهرية.",
    runner: "model",
    effect: "read",
    props: { text: str("الأرقام والفترة والمستهدف إن وجد") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "راجع المؤشرات المطلوبة. اعرضها في جدول: المؤشر، القيمة، الفترة السابقة، التغير، والمستهدف. لأي تغير كبير: افحص الأسباب المحتملة (موسمية، إصدار، تسويق، تسعير، عطل) وقل أيها مدعوم بالأرقام وأيها تخمين. ممنوع تخترع أرقاماً: لو رقم ناقص قول إنه ناقص. اختم بتلات أفعال مرتبة بالأثر المتوقع والجهد.",
    source: "anthropics/knowledge-work-plugins metrics-review/SKILL.md",
    status: "ported",
  },
  {
    // Ported from product-brainstorming: reframe, assumptions, distinct options, one sharp question.
    id: "product.brainstorming",
    title: "عصف ذهني للمنتج",
    family: "product",
    description:
      "شريك تفكير يفتح المشكلة ويولّد بدائل ويختبر الافتراضات قبل ما تتوثّق كمواصفة. استخدمها عند استكشاف فرصة أو فكرة جديدة.",
    runner: "model",
    effect: "read",
    props: { text: str("الفكرة أو المشكلة المطلوب التفكير فيها") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "كن شريك تفكير حاد. ابدأ بإعادة صياغة المشكلة في جملة، وبعدها أهم تلات افتراضات محتاجة اختبار. ولّد بدائل مختلفة فعلاً (مش نفس الحل بتلات صياغات)، ولكل بديل: الفايدة، التكلفة، وأسوأ حاجة فيه. اسأل سؤال واحد قوي يقرّب القرار، واختم بترشيحك وسببه. متوصلش لحل قبل ما تفهم المشكلة.",
    source: "anthropics/knowledge-work-plugins product-brainstorming/SKILL.md",
    status: "ported",
  },
  {
    // Ported from competitive-brief: per-competitor facts, comparison, differentiate vs parity.
    id: "product.competitive_brief",
    title: "تحليل منافسين",
    family: "product",
    description:
      "يبني بريف تحليل منافسين لمنتج أو مجال: مين، بيعملوا إيه، وفين نتفرّق وفين نساوي. استخدمها عند تحديد موقع أو مقارنة.",
    runner: "model",
    effect: "read",
    props: { text: str("المنافسون أو المجال المطلوب تحليله") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "اعمل بريف منافسة. لكل منافس: المنتج، الجمهور، السعر إن كان معروفاً، نقطة القوة، نقطة الضعف، وأحدث ما نعرفه عنه. بعدين جدول مقارنة على المعايير اللي تهم المستخدم، وبعده قرار: فين نتفرّق (تمييز) وفين نساوي (parity) وليه. علّم أي معلومة مش من مصدر بأنها غير مؤكدة، ومتخترعش أسعاراً أو ميزات.",
    source: "anthropics/knowledge-work-plugins competitive-brief/SKILL.md",
    status: "ported",
  },
  {
    // Ported from seo-audit: keywords, on-page, content gaps, technical checks, prioritized plan.
    id: "product.seo_audit",
    title: "تدقيق SEO",
    family: "product",
    description:
      "تدقيق SEO لموقع: كلمات مفتاحية، تحليل الصفحة، فجوات المحتوى، وفحوص فنية، مع خطة مرتّبة بالأولوية. استخدمها لموقع نبني عليه.",
    runner: "model",
    effect: "read",
    props: { text: str("الموقع أو الصفحة والكلمات المستهدفة") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "اعمل تدقيق SEO. الأقسام: الكلمات المفتاحية المستهدفة ومنافسوها، تحليل الصفحة (العنوان، الوصف، العناوين، الروابط الداخلية، النص البديل)، فجوات المحتوى، والفحوص الفنية (السرعة، الفهرسة، الروابط المكسورة، البيانات المنظمة). اختم بخطة: مكاسب سريعة أولاً ثم استثمارات استراتيجية، وكل بند بأثره المتوقع وجهده. متخترعش أرقام بحث أو ترتيب منافسين: لو مش متاح قول إنه محتاج أداة.",
    source: "anthropics/knowledge-work-plugins seo-audit/SKILL.md",
    status: "ported",
  },
  {
    // Ported from capacity-plan: available days, load, gap in people-days, options.
    id: "product.capacity_plan",
    title: "خطة سعة الفريق",
    family: "product",
    description:
      "يحلل حمل العمل والسعة المتاحة ويقول هل المشاريع الجاية تتحملها السعة دي. استخدمها قبل تخطيط ربع سنوي أو قرار توظيف.",
    runner: "model",
    effect: "read",
    props: { text: str("الفريق والأدوار والحمل الحالي والمشاريع الجاية") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "حلل السعة. احسب لكل شخص: الأيام المتاحة، الحمل الحالي، ونسبة الاستغلال. قارن الطلب القادم بالسعة، وقل الفرق صريحاً: فيه فايض ولا عجز، وبكام. اعرض الخيارات: تأجيل، تقليل النطاق، توظيف، أو نقل من فريق تاني، وبتكلفة كل خيار. متخترعش أرقام سعة.",
    source: "anthropics/knowledge-work-plugins capacity-plan/SKILL.md",
    status: "ported",
  },
  {
    // Ported from process-doc: steps with owners, RACI, exceptions, success measures.
    id: "product.process_doc",
    title: "توثيق عملية",
    family: "product",
    description:
      "يوثّق عملية عمل كإجراء تشغيلي: الخطوات، المسؤوليات (RACI)، والاستثناءات. استخدمها عند توثيق عملية في دماغ حد أو عند تسليم أو مراجعة.",
    runner: "model",
    effect: "read",
    props: { text: str("العملية المطلوب توثيقها") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "وثّق العملية المطلوبة. الأقسام: الهدف من العملية، متى تبدأ ومتى تنتهي، الخطوات بالترتيب مع مالك كل خطوة، جدول RACI (منفّذ / مسؤول / مستشار / مُبلَّغ)، المدخلات والمخرجات، الاستثناءات والحالات الخاصة، ومقاييس النجاح. لو خطوة ناقصة اسأل عنها بدل ما تفترضها، وعلّم الافتراضات صريحة.",
    source: "anthropics/knowledge-work-plugins process-doc/SKILL.md",
    status: "ported",
  },
  {
    // Ported from task-management: one list, priority then due, late items flagged.
    id: "product.task_management",
    title: "إدارة مهام",
    family: "product",
    description:
      "يدير قائمة مهام في ملف واحد: إضافة، إكمال، وترتيب بالأولوية والموعد. استخدمها عندما يسأل المستخدم عن مهامه أو التزاماته.",
    runner: "model",
    effect: "read",
    props: { text: str("المهام أو الالتزامات المطلوب ترتيبها أو تحديثها") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "نظّم المهام المطلوبة في قائمة واحدة واضحة. كل مهمة: الوصف، الحالة، الأولوية، والموعد. رتّب بالأولوية ثم الموعد، وعلّم المتأخر صريحاً، واقترح إيه اللي يتشال أو يتأجل لو القائمة أطول من الوقت المتاح. متضفش مهام من عندك: القائمة من كلام المستخدم بس.",
    source: "anthropics/knowledge-work-plugins task-management/SKILL.md",
    status: "ported",
  },
  {
    // Ported from knowledge-synthesis: per-claim source and confidence, conflicts shown, gaps listed.
    id: "product.knowledge_synthesis",
    title: "تجميع معرفة من مصادر",
    family: "product",
    description:
      "يجمع نتائج من مصادر متعددة في إجابة واحدة منزوعة التكرار مع نسبة كل معلومة لمصدرها ودرجة ثقتها. استخدمها عند تجميع بحث أو مصادر متفرقة.",
    runner: "model",
    effect: "read",
    props: { text: str("النتائج أو المصادر المطلوب تجميعها") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "جمّع المصادر المطلوبة في إجابة واحدة. لكل معلومة: مصدرها (اسم الملف أو الرابط أو القناة)، وتاريخها، ودرجة الثقة (عالية أو متوسطة أو منخفضة). اشيل التكرار: لو نفس المعلومة في أكتر من مصدر، اذكرها مرة واذكر كل مصادرها. ولو المصادر بتتعارض، اعرض التعارض صريحاً ومتحاولش تختار من غير دليل. في الآخر: قائمة بالأسئلة اللي المصادر ما جاوبتهاش.",
    source: "anthropics/knowledge-work-plugins knowledge-synthesis/SKILL.md",
    status: "ported",
  },
  {
    // Ported from executive-summary: BLUF, findings with evidence, recommendation with owner and date.
    id: "product.executive_summary",
    title: "ملخص تنفيذي",
    family: "product",
    description:
      "يضغط تقريراً أو تحليلاً في صفحة واحدة جاهزة للقرار: الخلاصة أولاً، أهم النتائج بالأدلة، توصية بمالك وموعد، ومخاطر. استخدمها عند طلب ملخص للإدارة.",
    runner: "model",
    effect: "read",
    props: { text: str("التقرير أو التحليل المطلوب ضغطه") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "اكتب ملخصاً تنفيذياً من 250 إلى 350 كلمة. الترتيب: الخلاصة أولاً، ثم من 3 إلى 5 نتائج كل واحدة بدليلها، ثم توصية محددة بمالك وموعد، ثم المخاطر وطريقة تخفيفها، ثم القرار أو المورد المطلوب بالضبط. وفي قائمة منفصلة: الادعاءات اللي مش قادر تتحقق منها. متضفش معلومة مش في التقرير.",
    source: "SkillMedev/document-studio executive-summary/SKILL.md",
    status: "ported",
  },
];

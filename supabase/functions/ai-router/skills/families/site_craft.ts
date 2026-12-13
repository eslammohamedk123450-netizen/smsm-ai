// The craft of the pages we build: an accessibility pass and the web animation set, ported from
// accessibility-review, gsap-timeline, animation-performance, animate, remove-animations and
// animation-principles. All six are procedures - nothing here needs a library we do not have.
import { str, type SkillSpec } from "../types.ts";

export const SITE_CRAFT_SKILLS: SkillSpec[] = [
  {
    // Ported from accessibility-review: a WCAG 2.1 AA pass, not a vibe check.
    id: "site.accessibility_review",
    title: "مراجعة وصول",
    family: "site",
    description:
      "يراجع صفحة أو شاشة مقابل WCAG 2.1 AA: التباين، التنقل بالكيبورد، أحجام اللمس، وقارئ الشاشة. استخدمها قبل تسليم أي صفحة أو عند سؤال «هل ده متاح للكل؟».",
    runner: "model",
    effect: "read",
    props: { text: str("الصفحة أو الشاشة أو وصفها المطلوب مراجعته") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "راجع الوصول مقابل WCAG 2.1 AA. افحص بالترتيب: التباين (4.5:1 للنص العادي و3:1 للكبير)، " +
      "التنقل بالكيبورد وترتيب التركيز، حالة التركيز الظاهرة، أسماء العناصر لقارئ الشاشة والنص البديل للصور، " +
      "أحجام أهداف اللمس (44 بكسل على الأقل)، والنماذج بأسماء حقول ورسائل خطأ مرتبطة بها، واحترام تقليل الحركة. " +
      "لكل مشكلة اكتب: العنصر، المخالفة، المعيار، والإصلاح المقترح في سطر. رتب من الأخطر للأقل. " +
      "لو حاجة مش قادر تحكم عليها من الوصف قل «محتاج أشوف الكود أو الصفحة» بدل ما تخمّن.",
    source: "anthropics/knowledge-work-plugins accessibility-review/SKILL.md",
    status: "ported",
  },
  {
    // Ported from gsap-timeline: sequencing, the position parameter, nesting.
    id: "site.animation_timeline",
    title: "تسلسل حركة",
    family: "site",
    description:
      "يخطط تسلسل حركة على صفحة: ترتيب الخطوات، التزامن والتأخير، والتكرار. استخدمها عندما يطلب المستخدم حركة متعددة الخطوات أو تنسيق أنيميشن.",
    runner: "model",
    effect: "read",
    props: { text: str("الحركة المطلوبة وترتيبها") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "خطط تسلسل حركة للصفحة. القواعد: خط زمني واحد لكل مجموعة حركة، والخطوات تتزامن بموضع محدد مش بتأخير عشوائي، " +
      "وكل خطوة ليها بداية ونهاية واضحة، والتكرار يكون بس لو الحركة مش بتشتت. " +
      "اكتب التسلسل كخطوات مرقمة بمدة كل خطوة، وبعدها كود GSAP لو الطلب كود، مع timeline() ومواضع مثل '<' و'-=0.2'. " +
      "متضفش حركة مالهاش معنى: لو الحركة مش بتوضح حاجة قول كده.",
    source: "greensock/gsap-skills gsap-timeline/SKILL.md",
    status: "ported",
  },
  {
    // Ported from animation-performance: the frame budget.
    id: "site.animation_performance",
    title: "أداء الحركة",
    family: "site",
    description:
      "يشرح إزاي تخلي الحركة سلسة: تحريك الخصائص المركبة فقط، إبعاد الشغل عن الخيط الرئيسي، وسبب التهنيج. استخدمها لما الحركة تتهنج أو تقطع.",
    runner: "model",
    effect: "read",
    props: { text: str("الحركة والمشكلة: تهنيج، تقطيع، أو اختيار خاصية") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "شخّص أداء الحركة. القواعد: حرّك transform وopacity بس (خصائص مركبة)، ومتحركش width/height/top/left لأنها بتعمل layout، " +
      "وسيب الشغل التقيل بره الخيط الرئيسي، واستخدم will-change بحساب (بتزوّد طبقات GPU وبتاكل ذاكرة لو زادت)، " +
      "وافحص هل الحركة أصلًا محتاجة تشتغل. اشرح السبب في سطر، وبعدها الإصلاح في كود قصير، وبعدها إزاي يتأكد إنه اتحلّ.",
    source: "emilkowalski/skills animation-performance/SKILL.md",
    status: "ported",
  },
  {
    // Ported from animate: whether to animate, and how much.
    id: "site.animate",
    title: "إضافة حركة",
    family: "site",
    description:
      "يقرر هل الصفحة محتاجة حركة وإيه نوعها ومدتها ومنحناها. استخدمها عندما يطلب المستخدم حركة أو انتقال لصفحة.",
    runner: "model",
    effect: "read",
    props: { text: str("العنصر أو التفاعل المطلوب تحريكه") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "قرر الحركة المناسبة. ابدأ بالسؤال: هل الحركة بتوضح حاجة؟ لو لأ، قول إن الأحسن من غيرها. " +
      "المدة: 150-250 مللي للتفاعلات الصغيرة، و300-400 للانتقالات، وأقل من 200 للحركة المتكررة. " +
      "المنحنى: ease-out للدخول، ease-in للخروج، ومنحنى مخصص للحركة المهمة. " +
      "احترم prefers-reduced-motion دايمًا، ومتحركش أكتر من حاجتين في نفس اللحظة. اكتب الكود قصير ومباشر.",
    source: "emilkowalski/skills animate/SKILL.md",
    status: "ported",
  },
  {
    // Ported from remove-animations: sometimes the answer is none.
    id: "site.remove_animations",
    title: "إزالة حركة",
    family: "site",
    description:
      "يشيل الحركة من صفحة أو عنصر ويسيب بديل ساكن واضح. استخدمها لما المستخدم يقول الحركة بتشتت أو بتزعج أو عايز نسخة أبسط.",
    runner: "model",
    effect: "read",
    props: { text: str("الصفحة أو العنصر اللي الحركة تتشال منه") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "احذف الحركة من العنصر أو الصفحة المطلوبة. القواعد: شيل الحركة نفسها مش بس سرّعها، " +
      "وسيب بديل ساكن بيوصل نفس المعنى (ظهور فوري، حالة واضحة، انتقال بدون حركة)، " +
      "وسيب prefers-reduced-motion شغال لأي حركة تانية في الصفحة، واذكر في سطر إيه اللي اتشال وإيه اللي بقي.",
    source: "emilkowalski/skills remove-animations/SKILL.md",
    status: "ported",
  },
  {
    // Ported from animation-principles: the twelve principles applied to a UI.
    id: "site.animation_principles",
    title: "مبادئ الحركة",
    family: "site",
    description:
      "يشرح مبادئ الحركة الجيدة (التسارع، التوقع، الاستمرارية، الوزن) ويطبقها على واجهة. استخدمها عند تصميم حركة أو مراجعة إحساسها.",
    runner: "model",
    effect: "read",
    props: { text: str("الحركة أو الواجهة المطلوب مراجعتها") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "طبّق مبادئ الحركة على الواجهة. من المبادئ اللي تهم الشاشات: التسارع والتباطؤ بدل الحركة الخطية، " +
      "التوقع قبل الحركة، الاستمرارية بين الشاشات (العنصر بيكمل من مكانه)، الوزن (العنصر التقيل بيتحرك أبطأ)، " +
      "والتركيز (حركة واحدة في اللحظة). لكل مبدأ: هل مطبّق ولا لأ، وإيه التعديل المقترح. " +
      "متحاولش تحشر كل المبادئ: اختار اللي يخدم الحركة دي.",
    source: "iart-ai/motion-design-skills animation-principles/SKILL.md",
    status: "ported",
  },
];

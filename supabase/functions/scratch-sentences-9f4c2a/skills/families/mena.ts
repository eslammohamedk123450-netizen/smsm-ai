// MENA localization, ported from the upstream mena-product-localization skill: everything it says
// about RTL, bidi, plurals, numerals and dates is a procedure we can follow; everything it says about
// law, tax and payments it refuses to invent, and so does this.
import { str, type SkillSpec } from "../types.ts";

export const MENA_SKILLS: SkillSpec[] = [
  {
    id: "site.mena_localization",
    title: "تعريب منتج لمنطقة MENA",
    family: "site",
    description:
      "يراجع أو يخطط تعريب واجهة عربية: RTL، النص المختلط، الجموع، الأرقام، التواريخ، العملة والضريبة، وحقول الهاتف والعنوان. استخدمها عند بناء صفحة أو شاشة عربية أو مراجعتها.",
    runner: "model",
    effect: "read",
    props: {
      text: str("الصفحة أو الشاشة أو المتطلب المطلوب تعريبه أو مراجعته"),
      locale: str("اللغة والبلد، مثل ar-EG أو ar-SA أو عابر للمنطقة"),
    },
    required: ["text"],
    priceKey: "content",
    instruction:
      "راجع أو خطط تعريب الواجهة المطلوبة للعربية. " +
      "ابدأ بالـ RTL: التخطيط المنطقي (start/end مش left/right)، عزل النص المختلط (bidi isolation) للأرقام والروابط والإيميلات، ترتيب التركيز بالكيبورد، والخطوط العربية. " +
      "ثم النصوص: الجموع العربية (مفرد ومثنى وجمع للقليل والكثير)، الأرقام العربية مقابل الهندية، التواريخ والتقويم، العملة والضريبة، ورسائل الدفع. " +
      "ثم الحقول: الهاتف والعنوان والاسم واللقب والنوع والرقم القومي - وقلل البيانات المطلوبة لأقل حد. " +
      "استخدم معايير معروفة عند الإشارة (CLDR/Intl، Unicode bidi، W3C i18n) واذكرها بالاسم. " +
      "لا تخترع قواعد قانونية أو ضريبية أو سياسات دفع أو متطلبات هوية: علّمها «مش معروف من المصادر» واطلب مراجعة متخصص. " +
      "اخرج بقائمة: حقائق من مصدر، افتراضات، مجهول، وخطوات تحقق.",
    source: "ArabAgentSkills/Skills mena-product-localization/SKILL.md",
    status: "ported",
  },
];

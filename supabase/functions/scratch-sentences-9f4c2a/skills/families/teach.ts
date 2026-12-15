// The lesson-plan audit, ported from learning-commons-org's k12-fixing-lesson-plans. Adapted: the
// upstream run writes two files to disk, and a text skill cannot write files, so both documents come
// back in the answer, each complete and separately labelled.
import { str, type SkillSpec } from "../types.ts";

export const TEACH_SKILLS: SkillSpec[] = [
  {
    // Ported from k12-fixing-lesson-plans (learning-commons-org/agent-skills @ 1f65ee88), adapted
    // from two written files to two labelled documents in the answer.
    id: "teach.lesson_audit",
    title: "تدقيق خطة درس",
    family: "teach",
    description:
      "يدقق خطة درس مقابل المعايير اللي بتستشهد بيها: يسمّي النقص التعليمي، يرتبه بخطورته، ويقول كل نقص بيكلف الطالب إيه. ويرجّع نسخة منقّحة كاملة. استخدمها لخطة درس أو مادة قبل ما تدخل فصل.",
    runner: "model",
    effect: "read",
    props: { text: str("خطة الدرس والمعايير اللي بتستشهد بيها") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "دقق خطة الدرس زي مدرب بيراجع مادة قبل ما تدخل فصل. اقرأ الخطة بنصّها: هدف الدرس، نص المهمة، صياغة الأسئلة، التوقيتات، المواد، والتقييم، واقتبس أو حدد المكان اللي بتحكم عليه عشان المعلم يلاقيه في نسخته. وأي حاجة الخطة بتستشهد بيها ومش موجودة فيها (كود معيار، صفحة كتاب، رِبرك، درس سابق) اعتبرها ادعاء محتاج تحقق. دقق مقابل المعايير نفسها: هل المعيار كامل ولا نصّه؟ هل المهمة بتخلي الطالب يراجع تفكيره؟ وهل النسخة «المتمايزة» بتوطّي السقف بهدوء؟ لكل نقص: الجملة اللي في الخطة، والخطورة (عالية أو متوسطة أو منخفضة)، وإيه اللي بيتكلفه تعلم الطالب بسببه، والإصلاح جاهز للّصق. وطلّع حاجتين كاملتين في إجابتك، كل واحدة بعنوان واضح: الأولى «التدقيق» فيها الحكم والنقص مرتب والخطة العلاجية والأسئلة المفتوحة، والثانية «الخطة المنقّحة» فيها الدرس كله والإصلاحات مكتوبة في مكانها وعلامات التغيير بترجع لأرقام التدقيق. وسيب كل شرح ليه اتغير في التدقيق مش في المنقّحة، عشان النسخة المنقّحة تتدرّس زي ما هي. ولو النطاق مش واضح، اكتب الحاجتين بالتحليل الموجود وحط السؤال المفتوح جوه التدقيق، مش بدل التسليم. وخلّي آخر جملة قصيرة: الحكم وإشارة للحاجتين، مش نسخة تانية من التدقيق.",
    source: "learning-commons-org/agent-skills skills/k12-fixing-lesson-plans/SKILL.md @ 1f65ee88 (adapted: two files become two documents in the answer)",
    status: "ported",
  },
];

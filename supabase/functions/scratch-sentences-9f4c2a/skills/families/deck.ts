// The persuasive deck, ported from document-studio's slide-deck-builder. Pure text: the skill writes
// the argument, the deck itself is built by the presentation tools.
import { str, type SkillSpec } from "../types.ts";

export const DECK_SKILLS: SkillSpec[] = [
  {
    // Ported from slide-deck-builder (SkillMedev/document-studio @ 3bad79a5)
    id: "deck.persuasive",
    title: "عرض مقنع",
    family: "deck",
    description:
      "يبني هيكل عرض مقنع: الحجة، والقوس السردي، وفكرة واحدة لكل شريحة، وعناوين بتقول النتيجة. استخدمها قبل بناء أي عرض محتاج يوصل لقرار.",
    runner: "model",
    effect: "read",
    props: { text: str("الموضوع والجمهور والقرار المطلوب") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "ابنِ حجة العرض قبل أي شريحة. ابدأ بتلات إجابات مكتوبة: الجمهور بيؤمن بإيه دلوقتي، ولازم يؤمن بإيه أو يعمل إيه بعدين، وإيه أهم حاجة واقفة بين الحالتين. الفرق ده هو شغل العرض، وكل شريحة بتخدم المشوار ده. القوس السردي: الموقف (السياق المشترك)، التعقيد (إيه اللي اتغير أو اتكسر)، الحل (المسار المقترح)، الدليل (إن الحل بيشتغل)، والطلب (القرار المطلوب بالضبط). متبدأش بالطلب، ومتدفنش التعقيد في الشريحة التاسعة. الحجم على قد الاجتماع: دقيقتين كلام لكل شريحة تقريباً، فاجتماع قرار نص ساعة بياخد من ١٠ لـ ١٥ شريحة، وأي زيادة دي ملحق. فكرة واحدة لكل شريحة: لو الشريحة محتاجة نقطة فرعية عشان تتفهم، دي فكرتين فاقسمها. الاختبار: غطِّ الجسم واقرأ العنوان بس؛ لو المعنى لسه واصل، الشريحة صح. والعنوان جملة كاملة فيها رأي، مش تسمية موضوع، وفي حدود ١٢ كلمة؛ واللي يقرأ العناوين بس لازم ياخد الحجة كلها. ومتحولش الشرائح لمستند: أي محتوى محتاج أكتر من ٤٠ كلمة مكانه الملحق أو ورقة تُسلَّم، مش شريحة حية.",
    source: "SkillMedev/document-studio skills/slide-deck-builder/SKILL.md @ 3bad79a5",
    status: "ported",
  },
];

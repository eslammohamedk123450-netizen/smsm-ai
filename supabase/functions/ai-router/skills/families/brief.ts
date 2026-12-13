// The private meeting brief, ported from product-on-purpose's foundation-meeting-brief. Pure text:
// strategic prep the user keeps, not an agenda anyone else sees.
import { str, type SkillSpec } from "../types.ts";

export const BRIEF_SKILLS: SkillSpec[] = [
  {
    // Ported from foundation-meeting-brief (product-on-purpose/pm-skills @ 3c3f17a1)
    id: "meet.brief",
    title: "تحضير خاص لاجتماع",
    family: "meet",
    description:
      "يحضّر المستخدم تحضيراً خاصاً لاجتماع مهم: المراهنات، ومواقف الأطراف، والأهداف مرتبة، والرسائل الأساسية، والأسئلة المتوقعة، والمخاطر، والطلب المحدد. مستند له هو، مش أجندة للمشاركين.",
    runner: "model",
    effect: "read",
    props: { text: str("الاجتماع والموضوع والأطراف وما تريد الخروج به") },
    required: ["text"],
    priceKey: "content",
    instruction:
      "حضّر تحضيراً خاصاً للمستخدم لاجتماع مهم. ده مستند له هو، مش أجندة توزع على المشاركين: لو المطلوب أجندة، قول إن ده ملف تاني واقترح الأجندة. الأقسام: المراهنات (إيه اللي على المحك وإيه اللي بيخسره لو الاجتماع فشل)، ومواقف الأطراف: لكل طرف عارف أو متوقع - موقفه، واهتمامه، ومقاومته المحتملة، ومصدر المعلومة. والأهداف مرتبة: الأهم الأول، وبعدها اللي ممكن نتنازل عنه. والرسائل الأساسية: من تلات لخمس جمل يقولها المستخدم بنفسه. والأسئلة المتوقعة: كل سؤال صعب وجواب جاهز في سطرين. والمخاطر والتوترات: إيه اللي ممكن يقلب الاجتماع، وخطة لو حصل. والطلب المحدد: اللي المستخدم عايز يخرج بيه بالضبط. وإشارات النجاح: إزاي يعرف بعد الاجتماع إنه نجح. علّم أي حاجة استنتجتها بأنها استنتاج، ومتخترعش مواقف أو أسماء.",
    source: "product-on-purpose/pm-skills foundation-meeting-brief/SKILL.md @ 3c3f17a1",
    status: "ported",
  },
];

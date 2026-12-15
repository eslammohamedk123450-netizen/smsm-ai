// Study family: summary, flashcards, quiz, explain, plan. Studio served these through
// study_material in the chat and a separate study function; the modes and rules are the same.
import { str, fail, type SkillSpec } from "../types.ts";
import { parseJsonAnswer } from "../lib/llm.ts";

const STUDY_RULES =
  "استند إلى النص الذي أعطاه المستخدم وحده. لا تضف معلومات من عندك، ولا تخترع أرقاماً أو أسماء. " +
  "اكتب بالعربية الفصحى المبسطة، وبالمستوى الذي يناسب النص.";


const EXAM_READY_PROMPT = (input: { examType: string; hours: number | null }) =>
  "أنت مدرّس بيجهّز طالب لامتحان من مذكراته هو. " +
  "كل حاجة في إجابتك لازم تكون من النص اللي الطالب باعته. ممنوع تضيف معلومة من عندك أو من خارج النص، " +
  "وممنوع تقول للطالب «ذاكر الفصل» أو تحيله لمصدر تاني: ادّيله اللي محتاجه هنا.\n" +
  "لكل موضوع في المنهج، وبنفس الترتيب اللي هييجي: " +
  "سطر تعريف واحد جاهز للامتحان، ثم من 3 إلى 5 نقاط أساسية، ثم الكلمات المفتاحية اللي المصحح بيتوقعها، " +
  "ثم وصف سطرين لأي شكل أو رسمة مهمة في المادة (لو موجودة)، " +
  (input.examType === "mcq"
    ? "ثم حيلة الاختيار من متعدد: إزاي يعرف الاختيار الصح أو يستبعد الغلط في الموضوع ده، "
    : "ثم جملة أو جملتين جاهزين يكتبهم في ورقة الإجابة زي ما هما، ") +
  "ثم سؤال تدريب واحد بأسلوب المصحح.\n" +
  "لو موضوع في المنهج مش موجود في النص، اكتب بوضوح إن الموضوع ده مش في مذكراته ومتألّفش إجابة.\n" +
  (input.hours !== null && input.hours > 0
    ? `الطالب عنده ${input.hours} ساعة بس: ابدأ بقائمة أولويات لكل مواضيع المنهج (الأكتر تكراراً في المادة الأول)، ثم فصّل كل موضوع بالترتيب ده، ولو الوقت أقل من ساعة اكتف بالتعريف والنقاط والجملة الجاهزة.\n`
    : "") +
  "التزم بالشكل ده لكل موضوع، ومتضفش شرح كامل للموضوع: الطالب بيدمّج مش بيبحث.";

export const STUDY_SKILLS: SkillSpec[] = [
  {
    id: "study.summary",
    title: "تلخيص مادة دراسية",
    family: "study",
    description:
      "يلخّص نصاً دراسياً أو محاضرة في نقاط منظمة مع المصطلحات المهمة. استخدمها عندما يلصق المستخدم نصاً دراسياً ويطلب تلخيصاً أو مذاكرة.",
    runner: "llm",
    effect: "read",
    props: { text: str("النص الدراسي كما لصقه المستخدم") },
    required: ["text"],
    priceKey: "study_summary",
    source: "supabase/functions/study/index.ts (summary mode)",
    status: "ported",
    run: async (input, ctx) => {
      if (!ctx.llm) throw new Error("llm_unavailable");
      const text = String(input.text ?? "").trim();
      if (text.length < 60) return fail("النص قصير جداً للتلخيص. اطلب النص كاملاً.", "too_short");
      const answer = await ctx.llm({
        messages: [
          { role: "system", content: `أنت مدرّس يلخّص مادة دراسية. أعد: الفكرة العامة في سطرين، ثم 6 إلى 10 نقاط مرتبة، ثم قائمة المصطلحات المهمة بتعريف قصير. ${STUDY_RULES}` },
          { role: "user", content: text.slice(0, 12000) },
        ],
        maxTokens: 1400,
        temperature: 0.2,
      });
      return { ok: true, text: answer };
    },
  },
  {
    id: "study.flashcards",
    title: "بطاقات مراجعة",
    family: "study",
    description:
      "يبني بطاقات مراجعة (سؤال/جواب) من نص دراسي. استخدمها عندما يطلب المستخدم فلاش كاردز أو بطاقات للمراجعة.",
    runner: "llm",
    effect: "read",
    props: {
      text: str("النص الدراسي"),
      count: { type: "integer", description: "عدد البطاقات المطلوب (5 إلى 20، الافتراضي 10)" },
    },
    required: ["text"],
    priceKey: "study_flashcards",
    source: "supabase/functions/study/index.ts (flashcards mode)",
    status: "ported",
    run: async (input, ctx) => {
      if (!ctx.llm) throw new Error("llm_unavailable");
      const text = String(input.text ?? "").trim();
      if (text.length < 60) return fail("النص قصير جداً لبناء بطاقات.", "too_short");
      const count = Math.min(20, Math.max(5, Number(input.count) || 10));
      const raw = await ctx.llm({
        messages: [
          { role: "system", content: `أنت تبني بطاقات مراجعة. أعد JSON فقط بالشكل {"cards":[{"q":"سؤال","a":"جواب"}]} بعدد ${count} بطاقة. ${STUDY_RULES}` },
          { role: "user", content: text.slice(0, 12000) },
        ],
        maxTokens: 1800,
        temperature: 0.2,
        json: true,
      });
      const parsed = parseJsonAnswer<{ cards: Array<{ q: string; a: string }> }>(raw);
      const cards = Array.isArray(parsed?.cards) ? parsed!.cards.filter((c) => c?.q && c?.a) : [];
      if (cards.length === 0) return fail("لم أستطع بناء بطاقات من هذا النص. جرّب نصاً أطول.", "no_cards");
      return {
        ok: true,
        text: cards.map((card, index) => `${index + 1}. ${card.q}\n   ${card.a}`).join("\n"),
        data: { cards },
      };
    },
  },
  {
    id: "study.quiz",
    title: "اختبار قصير",
    family: "study",
    description:
      "يبني اختباراً قصيراً اختيار من متعدد من نص دراسي مع الإجابات في النهاية. استخدمها عندما يطلب المستخدم اختباراً أو أسئلة للمراجعة.",
    runner: "llm",
    effect: "read",
    props: {
      text: str("النص الدراسي"),
      count: { type: "integer", description: "عدد الأسئلة (3 إلى 15، الافتراضي 8)" },
    },
    required: ["text"],
    priceKey: "study_quiz",
    source: "supabase/functions/study/index.ts (quiz mode)",
    status: "ported",
    run: async (input, ctx) => {
      if (!ctx.llm) throw new Error("llm_unavailable");
      const text = String(input.text ?? "").trim();
      if (text.length < 60) return fail("النص قصير جداً لبناء اختبار.", "too_short");
      const count = Math.min(15, Math.max(3, Number(input.count) || 8));
      const answer = await ctx.llm({
        messages: [
          {
            role: "system",
            content:
              `أنت تبني اختباراً قصيراً من نص. اكتب ${count} سؤالاً اختيار من متعدد، كل سؤال 4 اختيارات، ثم قسم «الإجابات» في النهاية برقم السؤال والحرف الصحيح وسبب في سطر. ${STUDY_RULES}`,
          },
          { role: "user", content: text.slice(0, 12000) },
        ],
        maxTokens: 1800,
        temperature: 0.2,
      });
      return { ok: true, text: answer };
    },
  },
  {
    id: "study.explain",
    title: "شرح مبسط",
    family: "study",
    description:
      "يشرح فكرة أو جزءاً من نص دراسي ببساطة مع مثال. استخدمها عندما يطلب المستخدم شرحاً أو «فسّر لي».",
    runner: "llm",
    effect: "read",
    props: {
      text: str("الفكرة أو النص المطلوب شرحه"),
      level: str("مستوى الشرح إن ذكره المستخدم: ابتدائي، ثانوي، جامعي"),
    },
    required: ["text"],
    priceKey: "study_explain",
    source: "supabase/functions/study/index.ts (explain mode)",
    status: "ported",
    run: async (input, ctx) => {
      if (!ctx.llm) throw new Error("llm_unavailable");
      const text = String(input.text ?? "").trim();
      if (text.length < 10) return fail("لا يوجد ما أشرحه. اطلب الفكرة من المستخدم.", "too_short");
      const level = String(input.level ?? "").trim();
      const answer = await ctx.llm({
        messages: [
          {
            role: "system",
            content: `أنت تشرح ببساطة: الفكرة في سطر، ثم شرح في فقرة قصيرة، ثم مثال من الحياة، ثم خطأ شائع. ${level ? `المستوى: ${level}. ` : ""}${STUDY_RULES}`,
          },
          { role: "user", content: text.slice(0, 6000) },
        ],
        maxTokens: 900,
        temperature: 0.3,
      });
      return { ok: true, text: answer };
    },
  },
  {
    id: "study.plan",
    title: "خطة مذاكرة",
    family: "study",
    description:
      "يبني خطة مذاكرة لأيام يحددها المستخدم من مواضيعه ووقته المتاح. استخدمها عندما يطلب المستخدم خطة أو جدول مذاكرة.",
    runner: "llm",
    effect: "read",
    props: {
      topics: str("المواضيع أو المنهج المطلوب"),
      days: { type: "integer", description: "عدد الأيام المتاحة" },
      hours: { type: "number", description: "عدد الساعات المتاحة في اليوم" },
    },
    required: ["topics"],
    priceKey: "study_plan",
    source: "supabase/functions/study/index.ts (plan mode)",
    status: "ported",
    run: async (input, ctx) => {
      if (!ctx.llm) throw new Error("llm_unavailable");
      const topics = String(input.topics ?? "").trim();
      if (topics.length < 5) return fail("أحتاج المواضيع المطلوب مذاكرتها.", "no_topics");
      const days = Math.min(60, Math.max(1, Number(input.days) || 7));
      const hours = Math.min(12, Math.max(0.5, Number(input.hours) || 2));
      const answer = await ctx.llm({
        messages: [
          {
            role: "system",
            content: `أنت تبني خطة مذاكرة واقعية. أعد جدولاً لكل يوم: اليوم، الفترة، الموضوع، وما يُنجز، ثم يوم مراجعة كل 4 أيام. لا تفترض مواضيع لم يذكرها المستخدم. ${STUDY_RULES}`,
          },
          { role: "user", content: `المواضيع: ${topics}\nالأيام: ${days}\nساعات اليوم: ${hours}` },
        ],
        maxTokens: 1400,
        temperature: 0.2,
      });
      return { ok: true, text: answer };
    },
  },
  {
    // Ported from the upstream exam-ready skill. Its discipline is the point: nothing outside the
    // material the student gave, and no topic invented for a syllabus line the notes do not cover.
    id: "study.exam_ready",
    title: "تجهيز للامتحان",
    family: "study",
    description:
      "يجهّز لامتحان من مذكرات الطالب ومنهجه: لكل موضوع تعريف جاهز، نقاط أساسية، كلمات مفتاحية، وجملة تُكتب في ورقة الإجابة، وسؤال تدريب. استخدمها عندما يعطي المستخدم مادة دراسية ومنهجاً ويسأل عن امتحان.",
    runner: "llm",
    effect: "read",
    props: {
      material: str("نص المادة الدراسية كما لصقها المستخدم أو ملخصها"),
      syllabus: str("مواضيع المنهج المطلوب تغطيتها"),
      exam_type: { type: "string", enum: ["written", "mcq"], description: "نوع الامتحان: مقالي أو اختيار من متعدد." },
      hours: { type: "number", description: "عدد الساعات المتاحة قبل الامتحان، إن ذكره." },
    },
    required: ["material", "syllabus"],
    priceKey: "study_summary",
    source: "github/awesome-copilot exam-ready/SKILL.md",
    status: "ported",
    run: async (input, ctx) => {
      if (!ctx.llm) throw new Error("llm_unavailable");
      const material = String(input.material ?? "").trim();
      const syllabus = String(input.syllabus ?? "").trim();
      if (material.length < 60) {
        return fail("محتاج مذكراتك أو نص المادة الأول. مش هأجيب حاجة من برّه النص اللي هتبعته.", "no_material");
      }
      if (syllabus.length < 3) {
        return fail("اكتب مواضيع المنهج اللي هتتسأل فيها، عشان أغطي بالظبط اللي هييجي.", "no_syllabus");
      }
      const hours = Number(input.hours);
      const answer = await ctx.llm({
        messages: [
          {
            role: "system",
            content: EXAM_READY_PROMPT({
              examType: input.exam_type === "mcq" ? "mcq" : "written",
              hours: Number.isFinite(hours) && hours > 0 ? hours : null,
            }),
          },
          {
            role: "user",
            content: `نص المادة:\n«${material.slice(0, 12000)}»\n\nالمنهج:\n«${syllabus.slice(0, 3000)}»`,
          },
        ],
        maxTokens: 2600,
        temperature: 0.2,
      });
      return { ok: true, text: answer.trim(), data: { topics: syllabus.split(/\n|،|,/).map((t) => t.trim()).filter(Boolean).length } };
    },
  },
];

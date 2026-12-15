// Voice and meetings, text side. Studio's voice function also transcribes audio; a chat turn here
// carries text, so these skills take the transcript the user pastes, exactly as the Studio chat
// tools did. Audio in/out stays on the Studio side until a speech key is configured here.
import { str, fail, type SkillSpec } from "../types.ts";

const NO_INVENTED =
  "لا تضف قراراً أو مهمة أو اسماً لم يرد في النص. ما لم يُذكر يُترك خارج الملخص.";

export const VOICE_SKILLS: SkillSpec[] = [
  {
    id: "voice.meeting_notes",
    title: "محضر اجتماع",
    family: "voice",
    description:
      "يحوّل نص اجتماع ملصوقاً في المحادثة إلى محضر بالقرارات والمهام والمسؤولين. متعملهاش لنص محاضرة أو درس؛ ده voice.notes. استخدمها فقط عندما يلصق المستخدم كلام الاجتماع نفسه.",
    runner: "llm",
    effect: "read",
    props: { text: str("نص الاجتماع المفرغ كما لصقه المستخدم، دون أي إضافة منك") },
    required: ["text"],
    priceKey: "meeting_notes",
    source: "supabase/functions/voice/index.ts (action=meeting) + chat_tools_study_voice.ts",
    status: "ported",
    run: async (input, ctx) => {
      if (!ctx.llm) throw new Error("llm_unavailable");
      const text = String(input.text ?? "").trim();
      if (text.length < 50) return fail("النص قصير جداً ليكون محضر اجتماع. اطلب النص كاملاً.", "too_short");
      const answer = await ctx.llm({
        messages: [
          {
            role: "system",
            content: `أنت تكتب محضر اجتماع عربي: الحاضرون إن ذُكروا، ملخص في نقاط، القرارات، جدول المهام (المهمة / المسؤول / الموعد) بما ورد فقط، والنقاط المفتوحة. ${NO_INVENTED}`,
          },
          { role: "user", content: text.slice(0, 12000) },
        ],
        maxTokens: 1400,
        temperature: 0.2,
      });
      return { ok: true, text: answer };
    },
  },
  {
    id: "voice.voice_summary",
    title: "تلخيص رسالة صوتية",
    family: "voice",
    description:
      "يلخّص نص رسالة صوتية ملصوقاً في المحادثة في ملخص قصير مع المهام المطلوبة. استخدمها فقط عندما يلصق المستخدم نص الرسالة الصوتية نفسه.",
    runner: "llm",
    effect: "read",
    props: { text: str("نص الرسالة الصوتية المفرغ كما لصقه المستخدم، دون أي إضافة منك") },
    required: ["text"],
    priceKey: "voice_summary",
    source: "supabase/functions/voice/index.ts (action=summarize) + chat_tools_study_voice.ts",
    status: "ported",
    run: async (input, ctx) => {
      if (!ctx.llm) throw new Error("llm_unavailable");
      const text = String(input.text ?? "").trim();
      if (text.length < 50) return fail("النص قصير جداً. اطلب النص المفرغ كاملاً.", "too_short");
      const answer = await ctx.llm({
        messages: [
          { role: "system", content: `لخّص الرسالة الصوتية في 3 إلى 5 نقاط، ثم سطر «المطلوب منك» إن كان فيها طلب. ${NO_INVENTED}` },
          { role: "user", content: text.slice(0, 8000) },
        ],
        maxTokens: 700,
        temperature: 0.2,
      });
      return { ok: true, text: answer };
    },
  },
  {
    id: "voice.notes",
    title: "ملاحظات محاضرة",
    family: "voice",
    description:
      "يحوّل نص محاضرة أو درس ملصوقاً في المحادثة إلى ملاحظات منظمة. متعملهاش لكلام اجتماع؛ ده voice.meeting_notes. استخدمها فقط عندما يلصق المستخدم نص المحاضرة نفسه.",
    runner: "llm",
    effect: "read",
    props: { text: str("نص المحاضرة المفرغ كما لصقه المستخدم، دون أي إضافة منك") },
    required: ["text"],
    priceKey: "voice_notes",
    source: "supabase/functions/voice/index.ts (action=notes)",
    status: "ported",
    run: async (input, ctx) => {
      if (!ctx.llm) throw new Error("llm_unavailable");
      const text = String(input.text ?? "").trim();
      if (text.length < 200) return fail("النص قصير جداً لملاحظات محاضرة. اطلب النص كاملاً.", "too_short");
      const answer = await ctx.llm({
        messages: [
          {
            role: "system",
            content: `حوّل نص المحاضرة إلى ملاحظات منظمة: عناوين رئيسية، نقاط تحت كل عنوان، ثم «أسئلة للمراجعة» بثلاثة أسئلة مما ورد. ${NO_INVENTED}`,
          },
          { role: "user", content: text.slice(0, 14000) },
        ],
        maxTokens: 1600,
        temperature: 0.2,
      });
      return { ok: true, text: answer };
    },
  },
  {
    id: "voice.interview",
    title: "تدريب مقابلة",
    family: "voice",
    description:
      "تدريب على مقابلة عمل: يقيّم إجابة المستخدم المكتوبة ويعطي ملاحظات ثم السؤال التالي. كل استدعاء دورة واحدة.",
    runner: "llm",
    effect: "read",
    props: {
      job: str("الوظيفة أو إعلانها كما ذكرها المستخدم"),
      answer: str("إجابة المستخدم عن آخر سؤال كما كتبها، أو طلبه بدء التدريب إن لم يجب بعد"),
      previous: str("الأسئلة والإجابات السابقة في هذا التدريب إن وُجدت"),
    },
    required: ["job", "answer"],
    priceKey: "voice_interview",
    source: "supabase/functions/voice/index.ts (action=interview)",
    status: "ported",
    run: async (input, ctx) => {
      if (!ctx.llm) throw new Error("llm_unavailable");
      const job = String(input.job ?? "").trim();
      if (job.length < 5) return fail("أحتاج الوظيفة التي يتدرب عليها المستخدم.", "no_job");
      const answer = String(input.answer ?? "").trim();
      const previous = String(input.previous ?? "").trim();
      const reply = await ctx.llm({
        messages: [
          {
            role: "system",
            content:
              "أنت مدرب مقابلات. قيّم الإجابة في 3 نقاط (قوة، ضعف، كيف تُحسَّن) في 4 أسطر، ثم اطرح سؤال المقابلة التالي فقط. " +
              "لا تمدح بلا سبب، ولا تفترض خبرة لم يذكرها. إن كانت الإجابة طلب بدء فابدأ بالسؤال الأول مباشرة.",
          },
          { role: "user", content: `الوظيفة: ${job}\n${previous ? `ما دار حتى الآن:\n${previous}\n` : ""}\nالإجابة: ${answer}` },
        ],
        maxTokens: 700,
        temperature: 0.3,
      });
      return { ok: true, text: reply };
    },
  },
];

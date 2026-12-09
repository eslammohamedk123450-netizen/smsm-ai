// The Gmail family as registry entries. Reads are `read` and act alone; everything else is `write`,
// carries an approval step, and only runs behind the gates in run.ts. Two operations are not skills
// at all in the sense of doing something: they are `hand_back`, and only return the steps.
import type { SkillSpec } from "../types.ts";
import { fail, str } from "../types.ts";
import { gmailExecutorFor } from "./executor.ts";
import { runGmailSkill } from "./run.ts";
import { GMAIL_SKILLS } from "./skills.ts";

// Two Gmail operations no agent should perform, whatever it is asked and whatever is approved: they
// change where his mail goes and whether it exists. They are `hand_back` skills - they run nothing
// and return the steps - so there is no code path in this family that could carry them out.
const GMAIL_HAND_BACK: SkillSpec[] = [
  {
    id: "gmail.forward_and_delegate",
    title: "خطوات تحويل البريد والوصول لحسابه",
    family: "gmail",
    description:
      "يجهّز خطوات تحويل كل البريد لعنوان تاني، أو إعطاء حد وصول لحساب جيميل بتاعه. ما بيعملش أي منهم بنفسه. استخدمها لما يطلب تحويل بريده أو إن حد يقرأ إيميله.",
    runner: "llm",
    effect: "read",
    tier: "hand_back",
    props: {
      target: str("العنوان اللي البريد هيتحوّل عليه، أو إيميل الشخص اللي هيوصله وصول"),
      mode: str("«تحويل» أو «وصول»"),
    },
    required: ["target"],
    source: "skills/gmail/family.ts (forwarding, filters and delegates have no skill and no slug here)",
    status: "ported",
    needs: ["a connected Gmail account to find the mailbox"],
    notes:
      "تسليم: ما بتنفذش أي أداة أصلاً. تحويل كل البريد بيبعت كل رسالة جاية لعنوان تاني، والمندوب يقدر يقرأ ويبعت باسمه، فالقرار له.",
    run: async (input) => {
      const target = String(input.target ?? "").trim();
      if (!target) return fail("محتاج العنوان أو إيميل الشخص.", "no_target");
      const mode = String(input.mode ?? "").trim() === "وصول" ? "وصول" : "تحويل";
      const steps = mode === "تحويل"
        ? [
          "ما عملتش تحويل. دي الخطوات:",
          "1. افتح mail.google.com، ومن الإعدادات (Settings) افتح تبويب Forwarding and POP/IMAP.",
          "2. اضغط Add a forwarding address، واكتب العنوان.",
          `3. جوجل هتبعت رسالة تأكيد على ${target}، لازم تفتحها وتأكد منها بنفسك.`,
          "4. بعد التأكيد اختار: تحويل كل الرسائل، أو الاحتفاظ بنسخة في الوارد.",
          "5. لو عايز تحويل مشروط (من مرسل معيّن أو بكلمة)، ده بيتعمل من Filters، وهو بيمشي على الرسائل الجديدة بس.",
        ]
        : [
          "ما عملتش وصول. دي الخطوات:",
          "1. افتح mail.google.com، ومن الإعدادات افتح تبويب Accounts.",
          `2. في «Grant access to your account»، اضغط Add another account، واكتب إيميل ${target}.`,
          "3. جوجل هتبعت دعوة، ولازم صاحب الحساب يقبلها بنفسه.",
          "4. المندوب يقدر يقرأ بريدك ويبعت منه، فهو مش زي «قراءة بس».",
        ];
      return {
        ok: true,
        text: steps.join("\n"),
        data: { handoff: true, mode, target },
      };
    },
  },
  {
    id: "gmail.delete_permanently",
    title: "خطوات حذف بريد نهائياً",
    family: "gmail",
    description:
      "يجهّز خطوات حذف رسائل من جيميل نهائياً (تجاوز السلة). ما بيحذفش أي بريد بنفسه. استخدمها بس لما يطلب حذف نهائي صراحة.",
    runner: "llm",
    effect: "read",
    tier: "hand_back",
    props: {
      what: str("اللي هيتمسح، زي: كل رسائل مرسل معيّن، أو رسائل أقدم من سنة"),
    },
    required: ["what"],
    source: "skills/gmail/family.ts (permanent delete has no skill and no slug here)",
    status: "ported",
    needs: ["a connected Gmail account to find the mailbox"],
    notes: "تسليم: ما بتنفذش أي أداة أصلاً. الحذف النهائي مش بيرجع، وقراره هو.",
    run: async (input) => {
      const what = String(input.what ?? "").trim();
      if (!what) return fail("محتاج تحديد اللي هيتمسح.", "no_target");
      return {
        ok: true,
        text: [
          `ما حذفتش حاجة. المطلوب: ${what}. دي الخطوات:`,
          "1. افتح mail.google.com، وحدد الرسائل المطلوبة (أو استخدم البحث).",
          "2. دوس Delete، كده بتروح للسلة (Trash).",
          "3. من السلة اختار Delete forever، أو Empty Trash now لو عايز تفضيها كلها.",
          "4. الحذف النهائي مفيش رجوع منه، وجوجل بتمسح السلة تلقائياً بعد فترة.",
          "5. لو عايز ده يتكرر تلقائياً، ده بيتعمل من Filters بخيار الحذف، وأنا مش هعمله من غيرك لأنه بيمسح بريد جاي على طول.",
        ].join("\n"),
        data: { handoff: true, what },
      };
    },
  },
];

// Every skill below runs one Composio tool on the person's own mailbox, and refuses with
// gmail_not_connected when no mailbox is linked (executor.ts). So the family has to say that: the
// needs line is what makes the catalog read 0 of the mailbox skills until the account is connected,
// instead of showing them available because the family needs no service key.
//
// The parenthetical is not decoration. The catalog decides which toolkit a need is about by matching
// /connected .*account/i and the toolkit's own name inside the string (skills-catalog/catalog.ts),
// and it can only do that in Latin letters. The Arabic sentence is what a person would read if a
// need is ever printed; the parenthesis is the machine's half. Drop it once the catalog carries an
// explicit toolkit instead of reading it out of the sentence.
export const GMAIL_ACCOUNT_NEED = "حساب جيميل مربوط (connected gmail account)";

export const GMAIL_SKILL_SPECS: SkillSpec[] = [
  ...GMAIL_SKILLS.map((skill): SkillSpec => ({
  id: skill.id,
  title: skill.title,
  family: "gmail",
  description: skill.description,
  runner: "job",
  effect: skill.tier === "read" ? "read" : "write",
  tier: skill.tier === "read" ? "act" : "approve",
  requiresApproval: skill.tier !== "read",
  toolPath: skill.tier === "draft" && skill.id === "gmail.forward_as_draft"
    ? "composio GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID, then GMAIL_CREATE_EMAIL_DRAFT"
    : `composio ${skill.toolSlug}`,
  props: skill.props,
  required: skill.required,
  source: "skills/gmail/skills.ts",
  status: "ported_needs_key",
  needs: [GMAIL_ACCOUNT_NEED],
  run: async (input, ctx) => {
    let execute;
    try {
      execute = await gmailExecutorFor(ctx.supabase);
    } catch {
      return fail("ربط جيميل غير مهيأ على الخادم الآن. لم يتم أي شيء.", "composio_unavailable");
    }
    const out = await runGmailSkill(skill.id, input, { userId: ctx.userId, execute, approval: ctx.approval, log: ctx.log });
    return {
      ok: out.ok,
      text: out.text,
      data: out.needsUser ? { needsUser: out.needsUser, result: out.data } : out.data,
      refused: out.refused,
    };
  },
})),
  ...GMAIL_HAND_BACK,
];

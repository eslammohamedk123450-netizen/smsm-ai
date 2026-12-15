// One dispatcher. Every skill runs by name, with its own runner and one failure shape.
//
// Registration is checked at the surface (`isSkillTool` / `getSkill` in registry.ts), not here: the
// tests that decide whether a skill may be registered have to be able to run it while it is still
// unregistered, otherwise nothing could ever pass for the first time. The planner reaches this
// function only through that surface.
import { fail, type SkillContext, type SkillResult, type SkillSpec } from "./types.ts";
import { getSpec } from "./all.ts";

/**
 * The two rules every text skill inherits, ported verbatim from Studio's chat_tools.ts. They were
 * written after the live chat invented a cafe name, a street, opening hours and a discount in one
 * batch: a skill may never state anything the user did not give.
 */
const NO_INVENTED_FACTS =
  "قاعدة ملزمة تسبق أي تعليم آخر: لا تذكر أي حقيقة أو اسم أو رقم أو سعر أو عنوان أو تاريخ أو خصم أو نسبة أو اسم أداة أو بيانات اعتماد لم يذكرها المستخدم في النص، " +
  "ولا تخمّن ولا تكمل من معرفتك. " +
  "لا تكتب أبداً أي خانة بين قوسين مربعين. املأ كل بيان تواصل أو هوية مما كتبه المستخدم حرفياً، وإن غاب بيان فاحذف سطره كلياً ولا تضع مكانه شيئاً. الرقم الذي تحسبه من أرقام المستخدم يُكتب محسوباً: " +
  "الرقم الذي تحسبه من أرقام المستخدم يُكتب محسوباً، وأي قيمة أعادتها أداة في هذه المحادثة تُكتب كما هي، ولا خانة مكانها.";

const SHAPE_RULE =
  "اكتب الإجابة نصاً كاملاً صالحاً للاستخدام كما هو، لا نموذجاً بخانات. " +
  "ممنوع أي قوسين مربعين في النص: املأ كل بيان تواصل (هاتف، بريد، اسم، عنوان) مما كتبه المستخدم، وإن لم يذكره فاترك ذلك السطر خارج الخطاب كلياً. " +
  "ولا تضع بين قوسين أبداً رقماً محسوباً من كلامه، ولا نسبة، ولا خصماً، ولا سعراً، ولا قيمة أعادتها أداة، ولا كلمة تحتاجها الجملة لتكون جملة. " +
  "كل تاريخ تكتبه يكون بتوقيت القاهرة، والتاريخ اليوم مذكور أدناه؛ لا تكتب تاريخاً غيره إلا إن ذكره المستخدم.";

function todayCairo(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/**
 * A text skill runs its own instruction on this platform's model pool. Studio handed the same
 * instruction to the model that was already answering the turn; here a tool result is untrusted
 * data the planner must not follow as instructions, so the skill has to do the writing itself.
 */
async function runInstruction(spec: SkillSpec, input: Record<string, unknown>, ctx: SkillContext): Promise<SkillResult> {
  if (!ctx.llm) return fail("لا يوجد موديل متاح لتنفيذ هذه المهارة الآن.", "llm_unavailable");
  const body = String(input.text ?? "").trim();
  if (!body) return fail("لم يصل نص. اطلب من المستخدم النص المطلوب، ولا تخمّنه من الرسالة السابقة.", "no_text");
  const limit = spec.maxInput;
  if (limit && body.length > limit) {
    return fail(
      `النص أطول من أن يُنفَّذ في مرور واحد (${body.length} حرفاً، والحد ${limit}). اطلب من المستخدم تقسيمه إلى أجزاء ثم أعد المحاولة على كل جزء.`,
      "too_long",
    );
  }
  const extras: string[] = [];
  if (spec.id === "writing.translate") extras.push(`\nاللغة الهدف: ${String(input.to ?? "").trim() || "العربية"}`);
  if (input.platform) extras.push(`\nالمنصة: ${String(input.platform).trim()}`);
  if (spec.id === "writing.formal_email" && input.to) extras.push(`\nالمرسل إليه: ${String(input.to).trim()}`);
  if (input.company) extras.push(`\nالشركة: ${String(input.company).trim()}`);
  if (input.entity) extras.push(`\nالجهة: ${String(input.entity).trim()}`);
  extras.push(`\nتاريخ اليوم (القاهرة): ${todayCairo()}`);

  const answer = await ctx.llm({
    messages: [
      { role: "system", content: `${NO_INVENTED_FACTS}\n${SHAPE_RULE}\n\n${spec.instruction ?? ""}${extras.join("")}` },
      { role: "user", content: body.slice(0, 8000) },
    ],
    maxTokens: 1600,
    temperature: 0.3,
  });
  return { ok: true, text: answer, data: { skill: spec.id, price_key: spec.priceKey ?? null } };
}

export async function runSkill(id: string, input: Record<string, unknown>, ctx: SkillContext): Promise<SkillResult> {
  const spec = getSpec(id);
  if (!spec) return fail("أداة غير معروفة.", "unknown_skill");
  try {
    if (spec.runner === "model") return await runInstruction(spec, input, ctx);
    if (!spec.run) return fail("هذه المهارة غير موصولة بعد على هذا الحساب.", "not_wired");
    return await spec.run(input, ctx);
  } catch (error) {
    const reason = error instanceof Error ? error.message.slice(0, 200) : "skill_failed";
    ctx.log?.({ skill: id, error: reason });
    return fail(`تعذّر تنفيذ المهارة (${reason}). لم يُنشأ أي ملف ولم يُحفظ شيء.`, "skill_failed");
  }
}

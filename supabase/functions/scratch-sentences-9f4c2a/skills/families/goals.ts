// أهدافي and the agent's own name and personality, as skills the planner can call.
//
// Six skills over one record: the same rows the site's «أهدافي» page reads and writes. A goal the
// person sets in the chat is the goal the site shows him, and a check-in he taps on the site is
// the one this bot remembers the next morning — there is no second copy anywhere.
//
// All six are `read` in the skill layer's sense: nothing outside this app changes. They write rows
// that belong to the person's own account in Solina, which is the same reasoning the vault's
// permission request is built on, and none of them reaches a calendar, a repository or a mailbox,
// so none of them needs the approval preview a write into somebody else's system gets.
//
// The tool contracts live in `_shared/goals.ts`, and a test here fails if this family drifts from
// them: the schema the planner sees and the schema the module validates against are one schema.
import { executeGoalsTool, goalsTools, PERSONA_NAME_MAX, PERSONA_TEXT_MAX, GOAL_TITLE_MAX, type GoalsClient } from "../../../_shared/goals.ts";
import { fail, str, type SkillContext, type SkillResult, type SkillSpec } from "../types.ts";

function declared(name: string) {
  const tool = goalsTools.find((item) => item.name === name);
  if (!tool) throw new Error(`goals_skill_missing_declaration:${name}`);
  return tool;
}

function asClient(ctx: SkillContext): GoalsClient {
  return ctx.supabase as GoalsClient;
}

/** One runner for all six: the module owns the words, the skills only carry the contract. */
async function run(tool: string, input: Record<string, unknown>, ctx: SkillContext): Promise<SkillResult> {
  const result = await executeGoalsTool(asClient(ctx), ctx.userId, tool, input);
  return result.ok ? { ok: true, text: result.text, data: result.data } : fail(result.text, result.refused);
}

const GOAL_PROP = str("عنوان الهدف زي ما المستخدم قاله، أو الـ id بتاعه.");
const STATUS_PROP = { type: "string", enum: ["active", "paused", "done"], description: "حالة الهدف: شغّال، أو واقف، أو خلص." };

export const GOALS_SKILLS: SkillSpec[] = [
  {
    id: "goals.list",
    title: "أهدافي وحالتها",
    family: "goals",
    description:
      "اعرض أهداف المستخدم كلها: كل هدف، الرقم اللي وصل له من هدفه، نسبة التقدّم، عدد المتابعات، وهل فيه متابعة مسجّلة النهاردة. استخدمها قبل أي كلام عن الأهداف وقبل تعديل هدف.",
    runner: "llm",
    effect: declared("goals.list").effect,
    tier: "act",
    props: {},
    required: [],
    source: "native: supabase/migrations/20261213020000_goals_and_agent_persona.sql",
    status: "native",
    needs: ["goals migration applied"],
    run: (input, ctx) => run("goals.list", input, ctx),
  },
  {
    id: "goals.create",
    title: "هدف جديد",
    family: "goals",
    description:
      "سجّل هدف جديد للمستخدم بعد ما يقول عايز يوصل لإيه. الهدف بيتحفظ في حسابه ويظهر في «أهدافي» على الموقع. اكتب العنوان بكلامه هو، وحدد الرقم اللي بيقيسه لو ذكره.",
    runner: "llm",
    effect: declared("goals.create").effect,
    tier: "act",
    props: {
      title: str(`عنوان الهدف بكلام المستخدم، لحد ${GOAL_TITLE_MAX} حرف.`),
      detail: str("تفصيلة واحدة لو قالها: ليه الهدف ده أو إزاي هيوصله. من غير اختراع."),
      unit: str("وحدة القياس اللي قالها، زي كلمة أو كيلو أو صفحة أو ساعة."),
      target: { type: "number", description: "الرقم اللي عايز يوصله، لو ذكره." },
      current: { type: "number", description: "الرقم اللي هو فيه دلوقتي، لو ذكره." },
    },
    required: ["title"],
    source: "native: supabase/migrations/20261213020000_goals_and_agent_persona.sql",
    status: "native",
    needs: ["goals migration applied"],
    run: (input, ctx) => run("goals.create", input, ctx),
  },
  {
    id: "goals.update",
    title: "تحديث هدف",
    family: "goals",
    description:
      "حدّث هدف موجود: غيّر الرقم اللي وصل له، أو أوقفه مؤقتًا، أو رجّعه شغّال، أو صحّح عنوانه. استخدم عنوان الهدف زي ما المستخدم قاله؛ ولو أكتر من هدف ليهم نفس الكلام، اسأله يقصد أنهي واحد.",
    runner: "llm",
    effect: declared("goals.update").effect,
    tier: "act",
    props: {
      goal: GOAL_PROP,
      current: { type: "number", description: "الرقم اللي وصل له دلوقتي." },
      status: STATUS_PROP,
      title: str("عنوان مصحّح للهدف، لو طلب تغييره."),
      detail: str("تفصيلة محدّثة للهدف، لو طلب تغييرها."),
    },
    required: ["goal"],
    source: "native: supabase/migrations/20261213020000_goals_and_agent_persona.sql",
    status: "native",
    needs: ["goals migration applied"],
    run: (input, ctx) => run("goals.update", input, ctx),
  },
  {
    id: "goals.checkin",
    title: "متابعة اليوم",
    family: "goals",
    description:
      "سجّل متابعة النهاردة لهدف: كلمة قصيرة عن اللي عمله، والرقم اللي وصله لو قاله. متابعة واحدة في اليوم، ومتابعة تانية نفس اليوم بتحدّث نفس اليوم مش بتضيف يوم جديد.",
    runner: "llm",
    effect: declared("goals.checkin").effect,
    tier: "act",
    props: {
      goal: GOAL_PROP,
      note: str("اللي عمله النهاردة بكلامه، جملة قصيرة."),
      value: { type: "number", description: "الرقم اللي وصله في الهدف النهاردة، لو ذكره." },
    },
    required: ["goal"],
    source: "native: supabase/migrations/20261213020000_goals_and_agent_persona.sql",
    status: "native",
    needs: ["goals migration applied"],
    run: (input, ctx) => run("goals.checkin", input, ctx),
  },
  {
    id: "persona.get",
    title: "اسم الوكيل وشخصيته",
    family: "goals",
    description: "اعرف الاسم والشخصية اللي المستخدم اختارهم لوكيله، قبل ما تعدّلهم أو لو سأل عنهم.",
    runner: "llm",
    effect: declared("persona.get").effect,
    tier: "act",
    props: {},
    required: [],
    source: "native: supabase/migrations/20261213020000_goals_and_agent_persona.sql",
    status: "native",
    needs: ["goals migration applied"],
    run: (input, ctx) => run("persona.get", input, ctx),
  },
  {
    id: "persona.set",
    title: "اسم وشخصية الوكيل",
    family: "goals",
    description:
      "سمّي الوكيل أو غيّر شخصيته بالكلام اللي المستخدم قاله. الاسم بيتحفظ في حسابه، وبيبقى هو اللي بيتكلم بيه في أي مكان. المنتج نفسه اسمه سولينا وما بيتغيّرش.",
    runner: "llm",
    effect: declared("persona.set").effect,
    tier: "act",
    props: {
      name: str(`الاسم اللي عايز ينادي بيه وكيله، لحد ${PERSONA_NAME_MAX} حرف.`),
      personality: str(`وصف شخصية الوكيل بكلام المستخدم: أسلوبه في الكلام والطريقة اللي بيحبها، لحد ${PERSONA_TEXT_MAX} حرف.`),
    },
    required: [],
    source: "native: supabase/migrations/20261213020000_goals_and_agent_persona.sql",
    status: "native",
    needs: ["goals migration applied"],
    run: (input, ctx) => run("persona.set", input, ctx),
  },
];

// The proof a contributed skill has to pass before it can reach a turn.
//
// It runs the retrieval the router actually uses, twice, against the skill's own trigger request:
//
//   green  the skill is active  -> retrieval must find it, and the context the planner gets must
//                                  carry its name and every one of its steps
//   red    the skill is pending -> retrieval must find nothing, so the same assertion must fail
//
// Red is the half that makes this a proof. A check that also passes with the skill withheld proves
// nothing about the skill, so a red run that passes refuses the skill instead of shipping it. The
// proof does not claim the model will follow the playbook; it claims the playbook is reachable for
// its own request with exactly the tools it names, and unreachable before it is proven.
import { buildLearnedSkillsContext, searchLearnedSkills, type LearnedSkill } from "../learned_skills.ts";
import { memorySupabase } from "./store.ts";
import type { Proof, ProofRun, SkillDraft } from "./types.ts";

export interface ProofDeps {
  userId: string;
  registeredTools: Set<string>;
  now?: () => Date;
  /** The retrieval the proof runs. Left out in production so the proof is always the router's own
   *  retrieval; a test passes its own to show what a broken retrieval does to the verdict. */
  search?: typeof searchLearnedSkills;
}

export function learnedSkillFromDraft(draft: SkillDraft, id = "proof"): LearnedSkill {
  return {
    id,
    name: draft.name,
    description: `${draft.description}\n\nبتتستخدم: ${draft.whenToUse}`,
    triggerExamples: [draft.triggerExample],
    steps: draft.steps.map((step, index) => ({ order: index + 1, instruction: step })),
  };
}

interface Run {
  run: ProofRun;
  found: number;
}

async function runAgainstRetrieval(draft: SkillDraft, deps: ProofDeps, status: "active" | "pending"): Promise<Run> {
  const skill = learnedSkillFromDraft(draft);
  const row = {
    id: "proof-row",
    user_id: deps.userId,
    name: skill.name,
    description: skill.description,
    trigger_examples: skill.triggerExamples,
    steps: skill.steps,
    status,
    updated_at: (deps.now ?? (() => new Date()))().toISOString(),
  };
  const search = deps.search ?? searchLearnedSkills;
  const found = await search(memorySupabase("user_learned_skills", [row]), deps.userId, draft.triggerExample);
  const context = buildLearnedSkillsContext(found);
  const carriesName = context !== null && context.includes(draft.name);
  const missing = draft.steps.filter((step) => !(context ?? "").includes(step.slice(0, 40)));
  const ok = found.length > 0 && carriesName && missing.length === 0;
  const detail = status === "active"
    ? ok
      ? `اتلاقت على الطلب ده، وكل خطوة وصلت للمساعد (${draft.steps.length} خطوة).`
      : found.length === 0
      ? "المهارة مش بتتلاقى على المثال اللي في الملف، فمش هتشتغل وقت الطلب."
      : missing.length
      ? `خطوات مش واصلة للمساعد: ${missing.length}`
      : "المهارة اتلاقت من غير اسمها."
    : found.length === 0
    ? "من غير ما تتثبت، المهارة مش بتوصل للمساعد. ده المطلوب."
    : "المهارة بتوصل للمساعد قبل ما تتثبت. الاختبار مش بيثبت حاجة.";
  return { run: { found: found.length > 0, ok, detail }, found: found.length };
}

/** Prove a draft, or say exactly which half failed. */
export async function proveSkill(draft: SkillDraft, deps: ProofDeps): Promise<Proof> {
  const at = (deps.now ?? (() => new Date()))().toISOString();
  const unknown = draft.tools.filter((tool) => !deps.registeredTools.has(tool));
  if (unknown.length) {
    return {
      request: draft.triggerExample,
      green: { found: false, ok: false, detail: "" },
      red: { found: false, ok: false, detail: "" },
      tools: draft.tools,
      passed: false,
      code: "missing_tool",
      detail: `المهارة بتطلب أداة مش عندنا: ${unknown[0]}.`,
      at,
    };
  }
  if (draft.steps.length === 0) {
    return {
      request: draft.triggerExample,
      green: { found: false, ok: false, detail: "" },
      red: { found: false, ok: false, detail: "" },
      tools: draft.tools,
      passed: false,
      code: "no_steps",
      detail: "المهارة مفيهاش خطوات، فمفيش حاجة تتثبت.",
      at,
    };
  }

  const green = await runAgainstRetrieval(draft, deps, "active");
  const red = await runAgainstRetrieval(draft, deps, "pending");
  const passed = green.run.ok && !red.run.ok;
  const code = green.run.ok === false
    ? (green.found === 0 ? "not_retrieved" : "steps_missing")
    : red.run.ok
    ? "red_passed"
    : "proven";
  const detail = passed
    ? "الاختبار عدّى: المهارة بتوصل للمساعد على طلبها، ومش بتوصل قبل ما تتثبت."
    : code === "red_passed"
    ? "الاختبار فشل: المهارة بتوصل للمساعد حتى وهي مش متثبتة، فالاختبار ده مش بيثبت حاجة."
    : green.run.detail;

  return { request: draft.triggerExample, green: green.run, red: red.run, tools: draft.tools, passed, code, detail, at };
}

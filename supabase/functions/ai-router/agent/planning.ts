// supabase/functions/ai-router/agent/planning.ts
//
// The planning stage: choose the steps, the order and the tool for each task, and revise the plan
// once when a step fails.
//
// Planning is separate from organising because they answer different questions. Organising asks what
// has to be true for the job to be done and what depends on what. Planning asks which skill does each
// of those things, in which order, with which input - and what to do differently when one of them
// fails.
//
// The rules in code:
//   * every step names a live skill and a task that exists; nothing else can be planned;
//   * a task that is his to do is never planned for the agent;
//   * a plan is bounded, and going over the bound is a refusal, never a silent trim;
//   * a revision may only touch steps that have not run yet, may add at most two steps, and may not
//     repeat the exact step that just failed: a retry is not a revision, and the loop must not spin;
//   * one revision per turn. The second is refused, so "try something else" cannot spend the turn.
//
// Nothing here calls a model: the parse, the checks and the revision rules are pure.

import type { Task } from "./organising.ts";

export interface PlannedStep {
  /** The task this step makes progress on. */
  task: string;
  /** The live skill it runs. */
  skill: string;
  input: Record<string, unknown>;
  /** One line: why this skill for this task. */
  why: string;
}

export const PLANNING_LIMITS = {
  steps: 6,
  /** Steps a single revision may add. */
  revisionSteps: 2,
  /** Revisions per turn. */
  revisions: 1,
};

export type PlanResult =
  | { ok: true; steps: PlannedStep[] }
  | { ok: false; error: string };

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function clean(value: unknown, limit = 300): string {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

/** The signature of a step, used to refuse a "revision" that repeats what just failed. */
export function stepSignature(step: Pick<PlannedStep, "skill" | "input">): string {
  return `${step.skill}:${JSON.stringify(step.input ?? {})}`;
}

/**
 * The model's plan, checked against the tasks that exist and the skills that are live. Everything
 * that can be wrong is refused here, so the act stage can run the list as given.
 */
export function checkPlan(
  raw: unknown,
  liveIds: ReadonlySet<string>,
  tasks: Task[],
  requiredFields?: ReadonlyMap<string, readonly string[]>,
): PlanResult {
  const list = asArray(raw);
  if (list.length === 0) return { ok: false, error: "الخطة فاضية، فمفيش حاجة هتتنفّذ." };
  if (list.length > PLANNING_LIMITS.steps) {
    return { ok: false, error: `الخطة فيها ${list.length} خطوة والحد ${PLANNING_LIMITS.steps}. قسّمها على مرتين.` };
  }
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const steps: PlannedStep[] = [];
  for (const [index, entry] of list.entries()) {
    const record = asRecord(entry);
    const task = clean(record.task, 60);
    const skill = clean(record.skill, 80);
    if (!byId.has(task)) return { ok: false, error: `الخطوة ${index + 1} مش مربوطة بمهمة موجودة ("${task}").` };
    if (byId.get(task)!.owner === "user") {
      return { ok: false, error: `المهمة "${task}" شغلك إنت، ومش من حقي أنفّذها.` };
    }
    if (!liveIds.has(skill)) return { ok: false, error: `الخطوة ${index + 1} بتطلب "${skill}" وهي مش مهارة متاحة.` };
    const input = asRecord(record.input);
    // A step that is missing what its skill reads fails inside the skill with a message about the
    // text, which hides the real problem: the plan never filled the field. Refuse it here instead.
    const missing = (requiredFields?.get(skill) ?? []).filter((field) => {
      const value = input[field];
      return value === undefined || value === null || String(value).trim() === "";
    });
    if (missing.length > 0) {
      return {
        ok: false,
        error: `الخطوة ${index + 1} ناقصة الحقول: ${missing.join("، ")} (المهارة ${skill}).`,
      };
    }
    steps.push({ task, skill, input, why: clean(record.why, 200) });
  }
  return { ok: true, steps };
}

export interface Revision {
  /** Steps that have not run and are dropped. */
  drop: string[];
  /** Steps added in their place. */
  add: PlannedStep[];
  why: string;
}

export type RevisionResult =
  | { ok: true; revision: Revision }
  | { ok: false; error: string };

/**
 * The model's revision, checked. A revision is not a retry: the step that just failed cannot come
 * back with the same skill and the same input, and it can only replace steps that have not run.
 */
export function checkRevision(input: {
  raw: unknown;
  liveIds: ReadonlySet<string>;
  tasks: Task[];
  /** The step that failed. */
  failed: PlannedStep;
  /** Steps that already ran: they cannot be dropped. */
  ran: string[];
  revisionsUsed: number;
}): RevisionResult {
  if (input.revisionsUsed >= PLANNING_LIMITS.revisions) {
    return { ok: false, error: "عدّيت الحد المسموح لتعديل الخطة في الدور ده، فمش هحاول تاني." };
  }
  const record = asRecord(input.raw);
  const drop = asArray(record.drop).map((value) => clean(value, 80)).filter(Boolean);
  for (const step of drop) {
    if (input.ran.includes(step)) return { ok: false, error: `الخطوة "${step}" اتنفّذت خلاص، مش هقدر أشيلها من الخطة.` };
  }
  const checked = checkPlan(record.add, input.liveIds, input.tasks);
  if (!checked.ok) return { ok: false, error: checked.error };
  if (checked.steps.length > PLANNING_LIMITS.revisionSteps) {
    return { ok: false, error: `التعديل بيضيف ${checked.steps.length} خطوة والحد ${PLANNING_LIMITS.revisionSteps}.` };
  }
  const failedSignature = stepSignature(input.failed);
  for (const step of checked.steps) {
    if (stepSignature(step) === failedSignature) {
      return {
        ok: false,
        error: "التعديل بيرجّع نفس الخطوة اللي فشلت بنفس المدخلات؛ ده تكرار مش تعديل.",
      };
    }
  }
  return { ok: true, revision: { drop, add: checked.steps, why: clean(record.why, 200) } };
}

/**
 * Apply a checked revision to the plan. Steps that ran keep their place; dropped steps disappear;
 * added steps go where the first dropped step was, or at the end.
 */
export function applyRevision(plan: PlannedStep[], revision: Revision, ran: string[]): PlannedStep[] {
  const kept = plan.filter((step) => !revision.drop.includes(step.skill) || ran.includes(step.skill));
  const insertAt = revision.drop.length
    ? Math.max(0, plan.findIndex((step) => revision.drop.includes(step.skill)))
    : kept.length;
  const next = [...kept];
  next.splice(insertAt, 0, ...revision.add);
  return next.slice(0, PLANNING_LIMITS.steps);
}

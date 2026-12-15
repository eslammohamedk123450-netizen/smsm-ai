// supabase/functions/ai-router/agent/organising.ts
//
// The organising stage: a messy request becomes an ordered set of tasks, with what depends on what
// made explicit. It is a separate stage because planning and coordinating both read it: planning
// needs the order and the tools, coordinating needs to know which tasks can run at the same time.
//
// The rules this stage enforces, in code:
//   * every task says what "done" looks like. A task with no outcome is refused, because a step
//     nobody can check is a step nobody can finish.
//   * a dependency must name a task that exists, and the graph must be acyclic. A cycle is reported
//     with the ids in it rather than silently ordered.
//   * a task owned by him is never in the ready set: the agent does not queue his work.
//   * the count is bounded, and going over the bound is a refusal, never a silent trim.
//
// The parse is pure: the model's JSON comes in, a validated plan or a refusal comes out. No model
// call happens here, so the stage can be tested without a provider.

export interface Task {
  id: string;
  /** What "done" looks like, in one line. */
  outcome: string;
  /** Ids that must finish first. */
  needs: string[];
  /** `agent` does it; `user` is his to do, and the agent never runs it. */
  owner: "agent" | "user";
  /** Which family the work leans on, when the model can tell. */
  family?: string;
}

export interface Organised {
  tasks: Task[];
  /** Deterministic order: dependencies first, otherwise the order the model gave. */
  order: string[];
  /** Tasks whose dependencies are all done and that the agent may start now. */
  ready: string[];
}

export interface OrganiseLimits {
  maxTasks?: number;
}

export const ORGANISE_LIMITS: Required<OrganiseLimits> = { maxTasks: 6 };

export type OrganiseResult =
  | { ok: true; organised: Organised }
  | { ok: false; error: string };

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function clean(value: unknown, limit = 300): string {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

/**
 * Validate and order the model's task list. Everything that can be wrong is checked here, so the
 * stages after this one can trust what they read.
 */
export function organise(raw: unknown, limits: OrganiseLimits = {}): OrganiseResult {
  const maxTasks = limits.maxTasks ?? ORGANISE_LIMITS.maxTasks;
  const list = asArray(raw);
  if (list.length === 0) return { ok: false, error: "مفيش أي مهمة في التنظيم، فمش هبدأ." };
  if (list.length > maxTasks) {
    return { ok: false, error: `عدد المهام أكبر من الحد (${list.length} من ${maxTasks}). قسّمها على مرتين.` };
  }

  const tasks: Task[] = [];
  const seen = new Set<string>();
  for (const [index, entry] of list.entries()) {
    const record = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
    const id = clean(record.id, 60) || `t${index + 1}`;
    if (seen.has(id)) return { ok: false, error: `فيه مهمتين بنفس المعرّف "${id}".` };
    const outcome = clean(record.outcome);
    if (!outcome) return { ok: false, error: `المهمة "${id}" من غير تعريف لمعنى إنها تخلص.` };
    const needs = asArray(record.needs).map((value) => clean(value, 60)).filter(Boolean);
    const owner = record.owner === "user" ? "user" : "agent";
    const family = clean(record.family, 40) || undefined;
    seen.add(id);
    tasks.push({ id, outcome, needs, owner, family });
  }

  for (const task of tasks) {
    for (const need of task.needs) {
      if (!seen.has(need)) return { ok: false, error: `المهمة "${task.id}" بتعتمد على "${need}" اللي مش موجودة.` };
      if (need === task.id) return { ok: false, error: `المهمة "${task.id}" بتعتمد على نفسها.` };
    }
  }

  const order = topological(tasks);
  if ("cycle" in order) {
    return { ok: false, error: `فيه اعتماد دائري بين المهام: ${order.cycle.join(" → ")}.` };
  }

  // Nothing is finished yet, so "ready" is exactly what has nothing before it - and never his work.
  const ready = tasks
    .filter((task) => task.owner === "agent" && task.needs.length === 0)
    .map((task) => task.id);

  return { ok: true, organised: { tasks, order: order.order, ready } };
}

/** Kahn's algorithm, stable in the input order: no dependency first, then the rest as given. */
function topological(tasks: Task[]): { order: string[] } | { cycle: string[] } {
  const remaining = new Map(tasks.map((task) => [task.id, new Set(task.needs)]));
  const order: string[] = [];
  let progressed = true;
  while (remaining.size > 0 && progressed) {
    progressed = false;
    for (const task of tasks) {
      if (!remaining.has(task.id)) continue;
      const needs = remaining.get(task.id)!;
      if (needs.size === 0) {
        order.push(task.id);
        remaining.delete(task.id);
        for (const other of remaining.values()) other.delete(task.id);
        progressed = true;
      }
    }
  }
  if (remaining.size === 0) return { order };
  return { cycle: [...remaining.keys()] };
}

/**
 * Which tasks may run together, once the finished set is known. Coordinating uses this to decide
 * what to hand to parallel workers: only tasks with no dependency on each other.
 */
export function parallelBatch(organised: Organised, finished: string[] = []): string[] {
  const done = new Set(finished);
  const batch: string[] = [];
  for (const id of organised.order) {
    if (done.has(id)) continue;
    const task = organised.tasks.find((entry) => entry.id === id);
    if (!task || task.owner !== "agent") continue;
    if (task.needs.every((need) => done.has(need))) batch.push(id);
  }
  return batch;
}

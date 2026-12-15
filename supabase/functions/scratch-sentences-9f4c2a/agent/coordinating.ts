// supabase/functions/ai-router/agent/coordinating.ts
//
// The coordinating stage: split the work across workers that run at the same time, and merge what
// comes back into one ledger.
//
// What it is allowed to split is decided by the organising stage, not here: only tasks with nothing
// before them, and never his own. What it is allowed to spend is decided by the turn's caps, shared
// across the workers rather than given to each of them.
//
// The rules in code:
//   * at most three workers, and never a task with an unfinished dependency;
//   * the action budget is the turn's, split across the workers, and a worker cannot raise it;
//   * a worker that fails is recorded with its own words - the merge never drops a failure to look
//     tidier;
//   * the merge is deterministic: the order of the tasks decides the order of the ledger, whatever
//     order the workers happen to finish in.
//
// The runner is injected, so this stage is tested without a model, a provider or a network.

import type { Organised, Task } from "./organising.ts";
import { parallelBatch } from "./organising.ts";

export interface WorkerResult {
  task: string;
  ok: boolean;
  /** What the worker says it did or could not do, in its own words. */
  words: string;
  /** Actions the worker actually spent. */
  actions: number;
  /** Anything the worker produced that the report may point at. */
  refs?: string[];
}

export const COORDINATING_LIMITS = {
  workers: 3,
  /** Actions per worker when the turn's budget is split. */
  actionsPerWorker: 2,
};

export interface CoordinateInput {
  organised: Organised;
  /** The turn's remaining action budget. */
  actions: number;
  /** The workers' entry point. Never given more than its share. */
  runWorker: (task: Task, budget: { actions: number }) => Promise<WorkerResult>;
  /** Tasks that already finished, so they are not handed out again. */
  finished?: string[];
  log?: (event: Record<string, unknown>) => void;
}

export interface Coordinated {
  results: WorkerResult[];
  /** Merged in task order, not in the order the workers finished. */
  merged: WorkerResult[];
  actions: number;
  /** Tasks that were ready but did not get a worker, so the report can say so. */
  skipped: string[];
}

/**
 * Run the tasks that may run together, bounded by workers and by the turn's actions, and merge what
 * comes back in the order the plan gave.
 */
export async function coordinate(input: CoordinateInput): Promise<Coordinated> {
  const ready = parallelBatch(input.organised, input.finished ?? []);
  const chosen = ready.slice(0, Math.max(0, COORDINATING_LIMITS.workers));
  const skipped = ready.slice(chosen.length);
  if (chosen.length === 0) return { results: [], merged: [], actions: 0, skipped };

  const share = Math.max(1, Math.min(COORDINATING_LIMITS.actionsPerWorker, Math.floor(input.actions / chosen.length)));
  // Results are collected as they finish, so the merge below has to put them back in the plan's
  // order - the screen and the report must not depend on which worker was quickest.
  const results: WorkerResult[] = [];
  await Promise.all(chosen.map(async (id) => {
    const task = input.organised.tasks.find((entry) => entry.id === id)!;
    try {
      const value = await input.runWorker(task, { actions: share });
      results.push({
        task: id,
        ok: value.ok === true,
        words: String(value.words ?? "").trim() || (value.ok ? "" : "العامل رجع من غير كلام."),
        actions: Math.max(0, Math.min(share, Number(value.actions) || 0)),
        refs: Array.isArray(value.refs) ? value.refs : undefined,
      });
    } catch (error) {
      results.push({
        task: id,
        ok: false,
        words: `العامل وقع قبل ما يرجّع نتيجة (${error instanceof Error ? error.message : "سبب غير معروف"}).`,
        actions: 0,
      });
    }
  }));

  const merged = [...results].sort(
    (a, b) => input.organised.order.indexOf(a.task) - input.organised.order.indexOf(b.task),
  );
  const actions = merged.reduce((total, result) => total + result.actions, 0);
  input.log?.({ coordinating: "done", workers: chosen.length, actions, failed: merged.filter((r) => !r.ok).length });

  return { results, merged, actions, skipped };
}

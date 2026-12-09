// supabase/functions/ai-router/agent/coordinating_test.ts
//
// The coordinating stage: what may be split, what each worker may spend, and how failures merge.

import { coordinate, COORDINATING_LIMITS, type WorkerResult } from "./coordinating.ts";
import { organise } from "./organising.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const organised = (() => {
  const result = organise([
    { id: "a", outcome: "أ", needs: [], owner: "agent" },
    { id: "b", outcome: "ب", needs: [], owner: "agent" },
    { id: "c", outcome: "ج", needs: ["a"], owner: "agent" },
    { id: "d", outcome: "د", needs: [], owner: "agent" },
    { id: "mine", outcome: "شغلي", needs: [], owner: "user" },
  ]);
  if (!result.ok) throw new Error(result.error);
  return result.organised;
})();

Deno.test("only tasks with nothing before them go to workers, and his never do", async () => {
  const handed: string[] = [];
  await coordinate({
    organised,
    actions: 6,
    runWorker: async (task): Promise<WorkerResult> => {
      handed.push(task.id);
      return { task: task.id, ok: true, words: "خلصت", actions: 1 };
    },
  });
  check(!handed.includes("c"), "a task with an unfinished dependency was handed to a worker");
  check(!handed.includes("mine"), "his own task was handed to a worker");
  check(handed.includes("a") && handed.includes("b"), "independent tasks were not handed out");
});

Deno.test("at most three workers run, and the rest are reported as skipped", async () => {
  const many = organise([
    { id: "a", outcome: "أ", needs: [], owner: "agent" },
    { id: "b", outcome: "ب", needs: [], owner: "agent" },
    { id: "c", outcome: "ج", needs: [], owner: "agent" },
    { id: "d", outcome: "د", needs: [], owner: "agent" },
  ]);
  check(many.ok, "the list was refused");
  if (!many.ok) return;
  const out = await coordinate({
    organised: many.organised,
    actions: 8,
    runWorker: async (task): Promise<WorkerResult> => ({ task: task.id, ok: true, words: "خلصت", actions: 1 }),
  });
  check(out.results.length === COORDINATING_LIMITS.workers, `${out.results.length} workers ran`);
  check(out.skipped.length === 1, `the fourth task was not reported as skipped (${out.skipped.length})`);
});

Deno.test("the action budget is the turn's, split across the workers", async () => {
  const budgets: number[] = [];
  const out = await coordinate({
    organised,
    actions: 4,
    runWorker: async (task, budget): Promise<WorkerResult> => {
      budgets.push(budget.actions);
      // A worker that overspends is capped by the merge, not trusted.
      return { task: task.id, ok: true, words: "خلصت", actions: budget.actions + 5 };
    },
  });
  check(budgets.every((share) => share <= COORDINATING_LIMITS.actionsPerWorker), "a worker was given more than its share");
  check(out.actions <= 4, `the workers spent ${out.actions} actions from a budget of 4`);
});

Deno.test("a worker that fails keeps its own words in the merge", async () => {
  const out = await coordinate({
    organised,
    actions: 6,
    runWorker: async (task): Promise<WorkerResult> =>
      task.id === "b"
        ? { task: "b", ok: false, words: "مقدرتش أوصل للملفات", actions: 1 }
        : { task: task.id, ok: true, words: "خلصت", actions: 1 },
  });
  const failed = out.merged.find((result) => result.task === "b");
  check(failed && failed.ok === false, "the failure disappeared from the merge");
  check(failed!.words.includes("مقدرتش"), "the failure lost its own words");
});

Deno.test("a worker that throws is a failure, not a hole in the merge", async () => {
  const out = await coordinate({
    organised,
    actions: 6,
    runWorker: async (task): Promise<WorkerResult> => {
      if (task.id === "a") throw new Error("boom");
      return { task: task.id, ok: true, words: "خلصت", actions: 1 };
    },
  });
  const crashed = out.merged.find((result) => result.task === "a");
  check(crashed && crashed.ok === false, "a crashed worker left no record");
  check(crashed!.words.includes("boom"), "the crash reason was lost");
});

Deno.test("the merge follows the plan's order, not the order workers finish", async () => {
  const out = await coordinate({
    organised,
    actions: 6,
    runWorker: async (task): Promise<WorkerResult> => {
      // The last task finishes first.
      await new Promise((resolve) => setTimeout(resolve, task.id === "a" ? 20 : 1));
      return { task: task.id, ok: true, words: "خلصت", actions: 1 };
    },
  });
  const order = out.merged.map((result) => result.task);
  check(order.join(",") === "a,b,d", `the merge order is ${order.join(",")}`);
});

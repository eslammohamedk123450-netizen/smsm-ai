// supabase/functions/ai-router/agent/organising_test.ts
//
// The organising stage: a messy request becomes ordered tasks with what depends on what, and every
// way that can go wrong is refused in words instead of ordered silently.

import { organise, parallelBatch } from "./organising.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const MESSY = [
  { id: "publish", outcome: "الموقع منشور على الدومين", needs: ["build"], owner: "agent" },
  { id: "content", outcome: "نصوص الصفحات جاهزة", needs: [], owner: "agent" },
  { id: "build", outcome: "الموقع مبني ومجرّب محلياً", needs: ["content"], owner: "agent" },
  { id: "domain", outcome: "صاحب الموقع يختار الدومين", needs: [], owner: "user" },
];

Deno.test("a messy list becomes an order that respects what depends on what", () => {
  const result = organise(MESSY);
  check(result.ok, `the list was refused: ${result.ok ? "" : result.error}`);
  if (!result.ok) return;
  const { order, tasks, ready } = result.organised;
  check(order.indexOf("content") < order.indexOf("build"), "a task came before what it depends on");
  check(order.indexOf("build") < order.indexOf("publish"), "publishing came before the build");
  check(tasks.length === 4, "a task was dropped or duplicated");
  check(ready.includes("content"), "a task with nothing before it was not ready");
  check(!ready.includes("build"), "a task whose dependency is unfinished was ready");
});

Deno.test("his own tasks are never in the ready set", () => {
  const result = organise(MESSY);
  check(result.ok, "the list was refused");
  if (!result.ok) return;
  check(!result.organised.ready.includes("domain"), "the agent queued his own task");
  check(result.organised.order.includes("domain"), "his task disappeared from the plan he reads");
});

Deno.test("a task with no outcome is refused, because nobody can check it", () => {
  const result = organise([{ id: "a", outcome: "  ", needs: [] }]);
  check(!result.ok, "a task with no outcome was accepted");
  if (!result.ok) check(result.error.includes("تخلص"), "the refusal does not say what is missing");
});

Deno.test("a dependency on a task that does not exist is refused", () => {
  const result = organise([{ id: "a", outcome: "حاجة", needs: ["ghost"] }]);
  check(!result.ok, "a dangling dependency was accepted");
  if (!result.ok) check(result.error.includes("ghost"), "the refusal does not name the missing task");
});

Deno.test("a cycle is refused and named, never ordered silently", () => {
  const result = organise([
    { id: "a", outcome: "أ", needs: ["b"] },
    { id: "b", outcome: "ب", needs: ["a"] },
  ]);
  check(!result.ok, "a cycle was accepted");
  if (!result.ok) check(result.error.includes("دائري"), "the refusal does not say it is a cycle");
});

Deno.test("too many tasks is a refusal, not a silent trim", () => {
  const many = Array.from({ length: 7 }, (_, index) => ({ id: `t${index}`, outcome: "حاجة", needs: [] }));
  const result = organise(many);
  check(!result.ok, "an oversized list was accepted");
  if (!result.ok) check(result.error.includes("7"), "the refusal does not say how many arrived");
});

Deno.test("what may run in parallel is only what does not depend on the rest", () => {
  const result = organise(MESSY);
  check(result.ok, "the list was refused");
  if (!result.ok) return;
  const batch = parallelBatch(result.organised);
  check(batch.includes("content"), "an independent task was left out of the batch");
  check(!batch.includes("build"), "a task that needs another one was batched with it");
  check(!batch.includes("domain"), "his own task was handed to a worker");
  const afterContent = parallelBatch(result.organised, ["content"]);
  check(afterContent.includes("build"), "the next task did not open up when its dependency finished");
});

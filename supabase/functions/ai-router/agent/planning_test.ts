// supabase/functions/ai-router/agent/planning_test.ts
//
// The planning stage: which skill does which task, and what a revision may and may not do.

import { applyRevision, checkPlan, checkRevision, PLANNING_LIMITS, stepSignature } from "./planning.ts";
import type { Task } from "./organising.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const TASKS: Task[] = [
  { id: "content", outcome: "النصوص جاهزة", needs: [], owner: "agent" },
  { id: "build", outcome: "الموقع مبني", needs: ["content"], owner: "agent" },
  { id: "domain", outcome: "هو يختار الدومين", needs: [], owner: "user" },
];
const LIVE = new Set(["writing.proofread", "design.website", "design.logo_svg"]);

Deno.test("a plan names a live skill for a task that exists", () => {
  const result = checkPlan([{ task: "content", skill: "writing.proofread", input: { text: "أ" }, why: "النصوص" }], LIVE, TASKS);
  check(result.ok, `a valid plan was refused: ${result.ok ? "" : result.error}`);
});

Deno.test("a plan that names a skill that is not live is refused by name", () => {
  const result = checkPlan([{ task: "content", skill: "gmail.search", input: {}, why: "?" }], LIVE, TASKS);
  check(!result.ok, "a skill that is not live was planned");
  if (!result.ok) check(result.error.includes("gmail.search"), "the refusal does not name the skill");
});

Deno.test("a plan never runs a task that is his", () => {
  const result = checkPlan([{ task: "domain", skill: "design.website", input: {}, why: "?" }], LIVE, TASKS);
  check(!result.ok, "his own task was planned for the agent");
  if (!result.ok) check(result.error.includes("domain"), "the refusal does not name the task");
});

Deno.test("a plan that is too long is refused, never trimmed", () => {
  const many = Array.from({ length: PLANNING_LIMITS.steps + 1 }, () => ({ task: "content", skill: "writing.proofread", input: {}, why: "?" }));
  const result = checkPlan(many, LIVE, TASKS);
  check(!result.ok, "an oversized plan was accepted");
  if (!result.ok) check(result.error.includes(String(PLANNING_LIMITS.steps)), "the refusal does not say the limit");
});

Deno.test("a revision replaces a failed step with a different one", () => {
  const failed = { task: "content", skill: "writing.proofread", input: { text: "أ" }, why: "?" };
  const result = checkRevision({
    raw: { drop: ["writing.proofread"], add: [{ task: "content", skill: "design.website", input: { brief: "ب" }, why: "طريقة تانية" }], why: "الأولى فشلت" },
    liveIds: LIVE,
    tasks: TASKS,
    failed,
    ran: [],
    revisionsUsed: 0,
  });
  check(result.ok, `a real revision was refused: ${result.ok ? "" : result.error}`);
  if (result.ok) {
    const next = applyRevision([failed, { task: "build", skill: "design.website", input: {}, why: "?" }], result.revision, []);
    check(next[0].skill === "design.website", "the revision did not replace the failed step in place");
    check(next.length === 2, "the revision changed the number of steps it should have");
  }
});

Deno.test("a revision that repeats the failed step is a retry, and is refused", () => {
  const failed = { task: "content", skill: "writing.proofread", input: { text: "أ" }, why: "?" };
  const result = checkRevision({
    raw: { drop: ["writing.proofread"], add: [{ task: "content", skill: "writing.proofread", input: { text: "أ" }, why: "تاني" }], why: "نفس الحاجة" },
    liveIds: LIVE,
    tasks: TASKS,
    failed,
    ran: [],
    revisionsUsed: 0,
  });
  check(!result.ok, "a retry was accepted as a revision");
  if (!result.ok) check(result.error.includes("تكرار"), "the refusal does not say it is a repeat");
  check(stepSignature(failed) === stepSignature({ skill: "writing.proofread", input: { text: "أ" } }), "two identical steps have different signatures");
});

Deno.test("a second revision in the same turn is refused", () => {
  const failed = { task: "content", skill: "writing.proofread", input: {}, why: "?" };
  const result = checkRevision({
    raw: { drop: [], add: [{ task: "content", skill: "design.website", input: {}, why: "?" }] },
    liveIds: LIVE,
    tasks: TASKS,
    failed,
    ran: [],
    revisionsUsed: PLANNING_LIMITS.revisions,
  });
  check(!result.ok, "a second revision was accepted");
});

Deno.test("a revision cannot drop a step that already ran", () => {
  const failed = { task: "content", skill: "writing.proofread", input: {}, why: "?" };
  const result = checkRevision({
    raw: { drop: ["design.website"], add: [] },
    liveIds: LIVE,
    tasks: TASKS,
    failed,
    ran: ["design.website"],
    revisionsUsed: 0,
  });
  check(!result.ok, "a step that already ran was dropped from the plan");
});

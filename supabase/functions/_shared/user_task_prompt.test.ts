import { assertEquals, assertMatch } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildUserTaskPrompt, readUserTaskPayload, taskReportSummary } from "./user_task_prompt.ts";

const owner = "123e4567-e89b-42d3-a456-426614174000";
const other = "123e4567-e89b-42d3-a456-426614174001";
const taskId = "123e4567-e89b-42d3-a456-426614174002";
const runId = "123e4567-e89b-42d3-a456-426614174003";

Deno.test("user task prompt says nobody will answer and carries the brief", () => {
  const prompt = buildUserTaskPrompt({
    title: "متابعة أسعار المنافسين",
    brief: "راجع أسعار أهم ٣ منافسين واكتب التغيير",
    cadence: "daily",
    timezone: "Africa/Cairo",
    runCount: 1,
    lastSummary: null,
    now: new Date("2026-12-13T07:00:00Z"),
  });
  assertMatch(prompt, /مش رسالة في الشات/);
  assertMatch(prompt, /راجع أسعار أهم ٣ منافسين/);
  assertMatch(prompt, /كل يوم/);
  assertMatch(prompt, /أول مرة/);
  assertMatch(prompt, /Africa\/Cairo/);
});

Deno.test("user task prompt carries the previous report so the run continues", () => {
  const prompt = buildUserTaskPrompt({
    title: "تقرير أسبوعي",
    brief: "لخّص الأرقام",
    cadence: "weekly",
    timezone: "Africa/Cairo",
    runCount: 4,
    lastSummary: "خلصت أول ٣ صفحات وباقي صفحة",
  });
  assertMatch(prompt, /المرة رقم 4/);
  assertMatch(prompt, /خلصت أول ٣ صفحات وباقي صفحة/);
  assertMatch(prompt, /كمّل من هنا/);
});

Deno.test("user task prompt forbids waiting for an answer and inventing work", () => {
  const prompt = buildUserTaskPrompt({
    title: "x",
    brief: "y",
    cadence: "manual",
    timezone: null,
    runCount: 1,
    lastSummary: null,
  });
  assertMatch(prompt, /متسألش سؤال وتستنى رد/);
  assertMatch(prompt, /متخترعش شغل/);
  assertMatch(prompt, /Africa\/Cairo/);
});

Deno.test("task report keeps whole lines and never grows past the cap", () => {
  assertEquals(taskReportSummary("  "), "");
  assertEquals(taskReportSummary("سطر واحد"), "سطر واحد");
  const long = Array.from({ length: 40 }, (_, index) => `سطر رقم ${index + 1} فيه كلام كتير`).join("\n");
  const summary = taskReportSummary(long, 120);
  assertEquals(summary.endsWith("…"), true);
  assertEquals(summary.length <= 121, true);
  assertEquals(summary.includes("\nسطر"), true);
});

Deno.test("scheduled task payload accepts only the matching owner", () => {
  const job = {
    id: "123e4567-e89b-42d3-a456-426614174004",
    user_id: owner,
    payload: { user_id: owner, task_id: taskId, run_id: runId, objective: "  اعمل التقرير  " },
  };
  assertEquals(readUserTaskPayload(job), {
    userId: owner,
    taskId,
    runId,
    objective: "اعمل التقرير",
  });
  assertEquals(
    readUserTaskPayload({ ...job, payload: { user_id: other, task_id: taskId, run_id: runId, objective: "x" } }),
    null,
  );
  assertEquals(
    readUserTaskPayload({ ...job, payload: { user_id: owner, task_id: "nope", run_id: runId, objective: "x" } }),
    null,
  );
  assertEquals(
    readUserTaskPayload({ ...job, payload: { user_id: owner, task_id: taskId, run_id: runId, objective: " " } }),
    null,
  );
});

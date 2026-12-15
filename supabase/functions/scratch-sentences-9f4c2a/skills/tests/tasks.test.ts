// Tasks and scheduling, proven against a stub database.
//
// What matters here is not that a row is written: it is that the agent cannot make a task that
// silently never runs, cannot guess which task the person meant, cannot claim a run started when
// the queue refused it, and reports the schedule in the same words the site shows.
import assert from "node:assert/strict";
import { runSkill } from "../runner.ts";
import { getSkill, skillAgentTools } from "../registry.ts";
import { resolveTask, TASK_SKILLS, taskLines, taskScheduleLine, taskStateWord, taskWhen, type TaskClient } from "../families/tasks.ts";
import type { SkillContext } from "../types.ts";

const userId = "00000000-0000-0000-0000-000000000001";

interface Call {
  name: string;
  args: Record<string, unknown>;
}

function stubClient(handler: (name: string, args: Record<string, unknown>) => unknown) {
  const calls: Call[] = [];
  const client: TaskClient = {
    rpc: (name, args) => {
      calls.push({ name, args: args ?? {} });
      try {
        return Promise.resolve({ data: handler(name, args ?? {}), error: null });
      } catch (error) {
        return Promise.resolve({ data: null, error: { message: (error as Error).message } });
      }
    },
  };
  return { client, calls };
}

function ctxFor(client: TaskClient): SkillContext {
  return { supabase: client as never, userId };
}

const TASK = {
  id: "11111111-1111-4111-8111-111111111111",
  title: "متابعة أسعار المنافسين",
  brief: "راجع أسعار أهم ٣ منافسين",
  state: "active",
  cadence: "daily",
  at_time: "09:00:00",
  weekday: null,
  interval_hours: null,
  run_at: null,
  timezone: "Africa/Cairo",
  next_run_at: "2026-12-14T07:00:00Z",
  last_run_at: null,
  last_status: null,
  last_summary: null,
  run_count: 0,
};

Deno.test("task.create: a daily task without a time is refused instead of never running", async () => {
  const { client, calls } = stubClient(() => null);
  const result = await runSkill("task.create", { title: "متابعة", brief: "راجع الأسعار", cadence: "daily" }, ctxFor(client));
  assert.equal(result.ok, false);
  assert.match(result.text, /الساعة كام/);
  assert.equal(calls.length, 0, "nothing is written when the schedule is incomplete");
});

Deno.test("task.create: a weekly task needs a day it can come back on", async () => {
  const { client } = stubClient(() => null);
  const result = await runSkill("task.create", { title: "تقرير", brief: "لخّص", cadence: "weekly", at_time: "18:30" }, ctxFor(client));
  assert.equal(result.ok, false);
  assert.match(result.text, /اليوم/);
});

Deno.test("task.create: writes the owner, the cadence and the time it was given", async () => {
  const { client, calls } = stubClient(() => TASK);
  const result = await runSkill(
    "task.create",
    { title: "متابعة أسعار المنافسين", brief: "راجع أسعار أهم ٣ منافسين", cadence: "daily", at_time: "9:00" },
    ctxFor(client),
  );
  assert.equal(result.ok, true, result.text);
  const write = calls.find((call) => call.name === "suly_task_create_for");
  assert.ok(write, "the task must be written through the owner-scoped function");
  assert.equal(write!.args.p_user_id, userId);
  assert.equal(write!.args.p_cadence, "daily");
  assert.equal(write!.args.p_at_time, "09:00");
  assert.equal(write!.args.p_weekday, null);
  assert.equal(write!.args.p_source, "chat");
  assert.match(result.text, /كل يوم 09:00/);
  assert.match(result.text, /صفحة المهام/);
});

Deno.test("task.create: an hourly task keeps its interval and drops the daily fields", async () => {
  const { client, calls } = stubClient(() => ({ ...TASK, cadence: "every_hours", at_time: null, interval_hours: 6 }));
  const result = await runSkill(
    "task.create",
    { title: "فحص", brief: "افحص الخدمة", cadence: "every_hours", interval_hours: 6, at_time: "09:00" },
    ctxFor(client),
  );
  assert.equal(result.ok, true, result.text);
  const write = calls.find((call) => call.name === "suly_task_create_for")!;
  assert.equal(write.args.p_interval_hours, 6);
  assert.equal(write.args.p_at_time, null);
  assert.match(result.text, /كل 6 ساعة/);
});

Deno.test("task.list: an empty account is told plainly, not shown an empty table", async () => {
  const { client } = stubClient(() => []);
  const result = await runSkill("task.list", {}, ctxFor(client));
  assert.equal(result.ok, true);
  assert.match(result.text, /مفيش مهام/);
});

Deno.test("task.list: every task carries its state, its schedule and the next time it comes back", async () => {
  const { client } = stubClient(() => [
    TASK,
    { ...TASK, id: "22222222-2222-4222-8222-222222222222", title: "تقرير", state: "paused", cadence: "manual", at_time: null, last_summary: "خلصت نص الشغل" },
  ]);
  const result = await runSkill("task.list", {}, ctxFor(client));
  assert.equal(result.ok, true);
  assert.match(result.text, /متابعة أسعار المنافسين — شغالة · كل يوم 09:00/);
  assert.match(result.text, /تقرير — موقوفة · لما تطلبها/);
  assert.match(result.text, /آخر مرة: خلصت نص الشغل/);
});

Deno.test("task.set_state: a task is found by the name the person used", async () => {
  const { client, calls } = stubClient((name) => {
    if (name === "suly_tasks_for") return [TASK];
    if (name === "suly_task_state_for") return { ...TASK, state: "paused", next_run_at: null };
    return null;
  });
  const result = await runSkill("task.set_state", { task: "أسعار المنافسين", state: "paused" }, ctxFor(client));
  assert.equal(result.ok, true, result.text);
  const write = calls.find((call) => call.name === "suly_task_state_for")!;
  assert.equal(write.args.p_task_id, TASK.id);
  assert.equal(write.args.p_state, "paused");
  assert.match(result.text, /موقوفة/);
});

Deno.test("task.set_state: two tasks with the same word are never guessed between", async () => {
  const twin = { ...TASK, id: "33333333-3333-4333-8333-333333333333", title: "أسعار المنافسين" };
  const { client, calls } = stubClient(() => [twin, { ...TASK, title: "أسعار المنافسين" }]);
  const result = await runSkill("task.set_state", { task: "أسعار المنافسين", state: "done" }, ctxFor(client));
  assert.equal(result.ok, false);
  assert.match(result.text, /أكتر من مهمة/);
  assert.equal(calls.filter((call) => call.name === "suly_task_state_for").length, 0);
});

Deno.test("task.run_now: a busy account is told to wait, not told it started", async () => {
  const { client } = stubClient((name) => {
    if (name === "suly_tasks_for") return [TASK];
    return { ok: false, code: "busy" };
  });
  const result = await runSkill("task.run_now", { task: "متابعة أسعار المنافسين" }, ctxFor(client));
  assert.equal(result.ok, false);
  assert.match(result.text, /شغالة دلوقتي على حسابك/);
});

Deno.test("task.run_now: a started run promises the report, not the result", async () => {
  const { client } = stubClient((name) => {
    if (name === "suly_tasks_for") return [TASK];
    return { ok: true, job_id: "job", run_id: "run" };
  });
  const result = await runSkill("task.run_now", { task: TASK.id }, ctxFor(client));
  assert.equal(result.ok, true);
  assert.match(result.text, /هبعتلك التقرير/);
});

Deno.test("task.create: every task skill is registered, acts in the turn and asks for no approval", () => {
  const tools = skillAgentTools();
  for (const skill of TASK_SKILLS) {
    const registered = getSkill(skill.id);
    assert.ok(registered, `${skill.id} is not in the registry`);
    assert.equal(skill.tier, "act");
    assert.equal(skill.effect, "read");
    const tool = tools.find((entry) => entry.name === skill.id);
    assert.ok(tool, `${skill.id} is missing from the planner surface`);
    assert.equal(tool.requiresApproval, false, `${skill.id} must not ask for approval`);
  }
});

Deno.test("task.list: the schedule is read back in the same words the site shows", () => {
  assert.equal(taskScheduleLine(TASK), "كل يوم 09:00");
  assert.equal(taskScheduleLine({ ...TASK, cadence: "weekly", weekday: 5, at_time: "20:15:00" }), "كل الجمعة 20:15");
  assert.equal(taskScheduleLine({ ...TASK, cadence: "every_hours", interval_hours: 3 }), "كل 3 ساعة");
  assert.equal(taskScheduleLine({ ...TASK, cadence: "manual" }), "لما تطلبها");
  assert.equal(taskStateWord("active"), "شغالة");
  assert.equal(taskWhen(null, "Africa/Cairo"), "مش مجدولة");
  assert.notEqual(taskWhen("2026-12-14T07:00:00Z", "Africa/Cairo"), "مش مجدولة");
  assert.match(taskLines([TASK]), /1\. متابعة أسعار المنافسين — شغالة/);
});

Deno.test("task.run_now: a reference that matches nothing is not found, and one that matches one is that task", async () => {
  const { client } = stubClient(() => [TASK]);
  const none = await resolveTask(client, userId, "حاجة مش موجودة");
  assert.equal(none.task, null);
  assert.equal(none.candidates.length, 0);
  const one = await resolveTask(client, userId, "أسعار");
  assert.equal(one.task?.id, TASK.id);
});

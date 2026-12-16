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

// The reminder path of task.create, in its own file so the gate moves one fingerprint and not four:
// specFingerprint hashes the test sources that cover a skill, and a test added to tasks.test.ts
// moves task.list, task.run_now and task.set_state too, none of which changed.

Deno.test("task.create: a reminder said after ten minutes is a once task ten minutes out", async () => {
  const { client, calls } = stubClient(() => ({ ...TASK, title: "أشرب مياه", cadence: "once", at_time: null, next_run_at: new Date(Date.now() + 600_000).toISOString() }));
  const before = Date.now();
  const result = await runSkill(
    "task.create",
    { title: "أشرب مياه", brief: "أشرب مياه", cadence: "once", after_minutes: 10 },
    ctxFor(client),
  );
  const after = Date.now();
  assert.equal(result.ok, true);
  const call = calls.find((entry) => entry.name === "suly_task_create_for");
  assert.ok(call);
  assert.equal(call!.args.p_cadence, "once");
  const runAt = new Date(String(call!.args.p_run_at)).getTime();
  assert.ok(runAt >= before + 9 * 60_000 && runAt <= after + 11 * 60_000, `run_at was ${call!.args.p_run_at}`);
  assert.match(result.text, /أشرب مياه/);
});

Deno.test("task.create: the same reminder asked twice makes one request key, a different one makes another", async () => {
  // The caller is the half that was wrong: the key hashed the run time, which is computed from
  // Date.now() with milliseconds and recomputed on every call, so a retried reminder made a new key
  // and the dedupe was off. This drives the skill twice with a fresh clock reading in between.
  const { client, calls } = stubClient(() => ({ ...TASK, title: "أشرب مياه", cadence: "once", at_time: null, next_run_at: new Date(Date.now() + 600_000).toISOString() }));
  const ctx = { ...ctxFor(client), requestKey: "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0" };
  await runSkill("task.create", { title: "أشرب مياه", brief: "أشرب مياه", cadence: "once", after_minutes: 10 }, ctx);
  await new Promise((resolve) => setTimeout(resolve, 30));
  await runSkill("task.create", { title: "أشرب مياه", brief: "أشرب مياه", cadence: "once", after_minutes: 10 }, ctx);
  await runSkill("task.create", { title: "أذاكر", brief: "أذاكر", cadence: "once", after_minutes: 10 }, ctx);
  await runSkill("task.create", { title: "أشرب مياه", brief: "أشرب مياه", cadence: "once", after_minutes: 20 }, ctx);
  const keys = calls.filter((entry) => entry.name === "suly_task_create_for").map((entry) => entry.args.p_request_key);
  assert.equal(keys.length, 4);
  assert.equal(keys[0], keys[1], "the same reminder asked twice made two request keys, so the dedupe is off");
  assert.notEqual(keys[0], keys[2], "two different reminders in one message collapsed into one key");
  assert.notEqual(keys[0], keys[3], "the same reminder at another time collapsed into the first");
});

Deno.test("task.create: the reminder is named in the description, so the model can find it", () => {
  const skill = getSkill("task.create");
  assert.ok(skill);
  for (const phrase of ["فكريني", "ذكرني", "نبهني"]) {
    assert.ok(String(skill!.description).includes(phrase), `the description does not mention ${phrase}`);
  }
});

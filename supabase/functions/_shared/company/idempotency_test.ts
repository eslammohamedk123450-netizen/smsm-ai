import { freshTaskId, normalizeIdempotencyKey, scheduleOccurrenceKey, taskIdForKey } from "./idempotency.ts";
import { handleCompanyRequest } from "./handler.ts";
import type { CompanyStore, DepartmentRunner } from "./handler.ts";
import { buildCompany } from "./roster.ts";
import type { Company, CompanyTaskResult } from "./types.ts";

/**
 * A retried send is one order, not two.
 *
 * These tests hold the property that matters once a schedule sends on its own:
 * the same idempotency key always produces the same task id, and the same task
 * id means the same order row, the same queued parts and the same day book
 * entry. Without a key nothing changes, because a person pressing send twice on
 * purpose is allowed to mean it.
 */

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("the same key is the same task id, and another key is another id", async () => {
  const one = await taskIdForKey("schedule:s1:2026-12-14T08:00");
  const same = await taskIdForKey("schedule:s1:2026-12-14T08:00");
  const other = await taskIdForKey("schedule:s1:2026-12-15T08:00");
  assert(/^task_[0-9a-f]{16}$/.test(one), `unexpected task id shape: ${one}`);
  assert(one === same, "the same key produced two task ids, so a retry would write a second order");
  assert(one !== other, "a different key reused the id, so two real sends would collapse into one order");
});

Deno.test("surrounding whitespace does not make a second key", async () => {
  const plain = await taskIdForKey("send-1");
  const padded = await taskIdForKey("  send-1  ");
  assert(plain === padded, "a padded retry of the same key was treated as a new send");
  assert(normalizeIdempotencyKey("   ") === "", "a blank key was treated as a key");
  assert(normalizeIdempotencyKey(undefined) === "", "a missing key became a key");
  assert(normalizeIdempotencyKey("x".repeat(500)).length === 200, "an enormous key was not capped");
});

Deno.test("no key means a fresh task every time, as before", async () => {
  const first = freshTaskId();
  const second = freshTaskId();
  assert(first !== second, "two sends with no key collapsed into one order");
  assert(/^task_[0-9a-f]{8}$/.test(first), `unexpected fresh id: ${first}`);
});

Deno.test("a schedule's two ticks in one minute are one occurrence, and the next day is another", () => {
  const first = scheduleOccurrenceKey("s1", "2026-12-14T08:00:12.000Z");
  const retry = scheduleOccurrenceKey("s1", "2026-12-14T08:00:58.000Z");
  const tomorrow = scheduleOccurrenceKey("s1", "2026-12-15T08:00:05.000Z");
  assert(first === retry, "two ticks of the same minute became two occurrences");
  assert(first !== tomorrow, "tomorrow's occurrence reused today's key");
});

function store(): CompanyStore & { tasks: CompanyTaskResult[] } {
  const companies: Company[] = [];
  const tasks: CompanyTaskResult[] = [];
  return {
    tasks,
    listCompanies: async () => [...companies].reverse(),
    loadCompany: async (_userId, companyId) =>
      (companyId ? companies.find((company) => company.id === companyId) : companies[companies.length - 1]) ?? null,
    saveCompany: async (_userId, company) => {
      const saved: Company = { ...company, id: company.id || crypto.randomUUID() };
      const at = companies.findIndex((candidate) => candidate.name === saved.name);
      if (at >= 0) companies[at] = saved;
      else companies.push(saved);
      return saved;
    },
    listTasks: async (_userId, companyId, limit) =>
      tasks.filter((task) => task.companyId === companyId).slice(0, limit),
    // The table upserts on id, so the memory store does too: that is what makes
    // a retry land on the same row.
    saveTask: async (_userId, task) => {
      const at = tasks.findIndex((existing) => existing.id === task.id);
      if (at >= 0) tasks[at] = task;
      else tasks.unshift(task);
    },
  };
}

const runner: DepartmentRunner = async () => ({ content: "خطة الشهر جاهزة.", calls: 1 });

Deno.test("a retried send with the same key writes one order and queues one set of parts", async () => {
  const memory = store();
  const queued: string[] = [];
  const daybook: string[] = [];
  await handleCompanyRequest({
    body: { action: "create", name: "بيت القهوة", field: "كافيه ومحمصة" },
    userId: "user-1",
    store: memory,
    runDepartment: runner,
  });

  const send = () => handleCompanyRequest({
    body: {
      action: "task",
      objective: "اعمل خطة تسويق للشهر الجاي",
      idempotencyKey: scheduleOccurrenceKey("s1", "2026-12-14T18:00:00.000Z"),
    },
    userId: "user-1",
    store: memory,
    runDepartment: runner,
    now: () => "2026-12-14T18:00:00.000Z",
    queueParts: async ({ task }) => { queued.push(task.id); return task.route.departmentKeys.length; },
    writeDaybook: async ({ task }) => { daybook.push(task.id); },
  });

  const first = await send();
  const retry = await send();
  assert(first.status === 202 && retry.status === 200, `a send failed: ${first.status}/${retry.status}`);
  const firstTask = first.body.task as CompanyTaskResult;
  const retryTask = retry.body.task as CompanyTaskResult;
  assert(firstTask.id === retryTask.id, `the retry made a second task: ${firstTask.id} then ${retryTask.id}`);
  assert(memory.tasks.length === 1, `the retry left ${memory.tasks.length} tasks`);
  assert(queued.length === 1 && queued[0] === firstTask.id, "the retry queued the parts a second time");
  assert(daybook.length === 1 && daybook[0] === firstTask.id, "the retry wrote the order to the day book again");
  // The replay hands back the order as it stands. A retry that rebuilds it moves
  // the stages to the retry's clock, and the day book reads those stages.
  assert(
    JSON.stringify(retryTask.stages) === JSON.stringify(firstTask.stages),
    `the retry moved the stages: ${JSON.stringify(firstTask.stages)} then ${JSON.stringify(retryTask.stages)}`,
  );

  const otherOccurrence = await handleCompanyRequest({
    body: {
      action: "task",
      objective: "اعمل خطة تسويق للشهر الجاي",
      idempotencyKey: scheduleOccurrenceKey("s1", "2026-12-15T18:00:00.000Z"),
    },
    userId: "user-1",
    store: memory,
    runDepartment: runner,
    now: () => "2026-12-15T18:00:00.000Z",
    queueParts: async ({ task }) => { queued.push(task.id); return task.route.departmentKeys.length; },
    writeDaybook: async ({ task }) => { daybook.push(task.id); },
  });
  assert((otherOccurrence.body.task as CompanyTaskResult).id !== firstTask.id, "tomorrow's send collapsed into today's order");
  const distinct = new Set(memory.tasks.map((task) => task.id));
  assert(distinct.size === 2, `expected two orders for two occurrences, got ${distinct.size}`);
});

Deno.test("a send with no key is still a new order every time", async () => {
  const memory = store();
  await handleCompanyRequest({
    body: { action: "create", name: "بيت القهوة", field: "كافيه ومحمصة" },
    userId: "user-1",
    store: memory,
    runDepartment: runner,
  });
  const send = () => handleCompanyRequest({
    body: { action: "task", objective: "اعمل خطة تسويق" },
    userId: "user-1",
    store: memory,
    runDepartment: runner,
    now: () => "2026-12-14T18:00:00.000Z",
    queueParts: async () => 1,
    writeDaybook: async () => {},
  });
  const first = await send();
  const second = await send();
  assert((first.body.task as CompanyTaskResult).id !== (second.body.task as CompanyTaskResult).id, "two keyless sends collapsed into one order");
  assert(memory.tasks.length === 2, `expected two orders, got ${memory.tasks.length}`);
});

Deno.test("the company the send needs is the one that exists", async () => {
  const memory = store();
  const missing = await handleCompanyRequest({
    body: { action: "task", objective: "اعمل خطة", idempotencyKey: "k1" },
    userId: "user-1",
    store: memory,
    runDepartment: runner,
    queueParts: async () => 1,
    writeDaybook: async () => {},
  });
  assert(missing.status === 409, `a send with no company returned ${missing.status}`);
  const company = buildCompany({ name: "بيت القهوة", field: "كافيه" });
  assert(company.departments.length > 0, "the fixture company has no departments");
});

import { buildCompany } from "./roster.ts";
import { buildDayView } from "./daybook.ts";
import { handleCompanyRequest } from "./handler.ts";
import type { CompanyStore, DepartmentRunner } from "./handler.ts";
import type { Company, CompanyTaskResult } from "./types.ts";

/**
 * The handler is where a page request becomes a company task. These tests run
 * it against a memory store and a scripted department, so what they prove is
 * the rules: no company, no task; a bad name is refused in his words; a task
 * comes back and is remembered; a department that fails is not saved as a
 * finished job.
 */

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function memoryStore(): CompanyStore & { companies: Map<string, Company>; tasks: CompanyTaskResult[] } {
  const companies = new Map<string, Company>();
  const tasks: CompanyTaskResult[] = [];
  return {
    companies,
    tasks,
    loadCompany: async (userId) => companies.get(userId) ?? null,
    saveCompany: async (userId, company) => { companies.set(userId, company); },
    listTasks: async (_userId, limit) => tasks.slice(0, limit),
    saveTask: async (_userId, task) => { tasks.unshift(task); },
  };
}

const runner: DepartmentRunner = async () => ({
  content: "خطة الشهر: 3 منشورات في الأسبوع، والقياس على عدد الرسائل.",
  calls: 1,
});

Deno.test("a company is created, then read back", async () => {
  const store = memoryStore();
  const created = await handleCompanyRequest({
    body: { action: "create", name: "بيت القهوة", field: "كافيه ومحمصة" },
    userId: "user-1",
    store,
    runDepartment: runner,
  });
  assert(created.status === 200, `create failed: ${created.status}`);
  assert((created.body.company as Company).departments.length === 9, "the created company has no departments");

  const state = await handleCompanyRequest({ body: { action: "state" }, userId: "user-1", store, runDepartment: runner });
  assert(state.status === 200, "state failed");
  assert((state.body.company as Company | null)?.name === "بيت القهوة", "the company was not remembered");
  assert(Array.isArray(state.body.tasks) && (state.body.tasks as unknown[]).length === 0, "a new company has tasks");
});

Deno.test("a company with no name is refused in a sentence he can act on", async () => {
  const store = memoryStore();
  const response = await handleCompanyRequest({
    body: { action: "create", name: "", field: "كافيه" },
    userId: "user-1",
    store,
    runDepartment: runner,
  });
  assert(response.status === 400, `expected 400, got ${response.status}`);
  assert(String(response.body.error).includes("اسم الشركة"), "the refusal does not say what to fix");
  assert(store.companies.size === 0, "a refused company was saved");
});

Deno.test("a task with no company is refused, not invented", async () => {
  const store = memoryStore();
  const response = await handleCompanyRequest({
    body: { action: "task", objective: "اعمل خطة تسويق" },
    userId: "user-1",
    store,
    runDepartment: runner,
  });
  assert(response.status === 409, `expected 409, got ${response.status}`);
  assert(store.tasks.length === 0, "a task was saved without a company");
});

Deno.test("a task is routed, worked, reviewed and remembered", async () => {
  const store = memoryStore();
  await handleCompanyRequest({
    body: { action: "create", name: "بيت القهوة", field: "كافيه" },
    userId: "user-1",
    store,
    runDepartment: runner,
  });
  const response = await handleCompanyRequest({
    body: { action: "task", objective: "اعمل خطة تسويق للشهر الجاي" },
    userId: "user-1",
    store,
    runDepartment: runner,
  });
  assert(response.status === 200, `task failed: ${response.status}`);
  const task = response.body.task as CompanyTaskResult;
  assert(task.status === "done", `expected done, got ${task.status}`);
  assert(task.work[0].departmentKey === "marketing", "the task did not land on marketing");
  assert(store.tasks.length === 1, "the task was not saved");
  assert(store.tasks[0].id === task.id, "the saved task is not the one returned");
});

Deno.test("a department that throws is a failed task, not a quiet success", async () => {
  const store = memoryStore();
  await handleCompanyRequest({
    body: { action: "create", name: "بيت القهوة", field: "كافيه" },
    userId: "user-1",
    store,
    runDepartment: runner,
  });
  const response = await handleCompanyRequest({
    body: { action: "task", objective: "اعمل خطة تسويق للشهر الجاي" },
    userId: "user-1",
    store,
    runDepartment: async () => ({ content: "", calls: 0, error: "model_unavailable" }),
  });
  const task = response.body.task as CompanyTaskResult;
  assert(task.status === "failed", `expected failed, got ${task.status}`);
  assert(task.answer.length > 0, "a failed task has nothing to read");
});

Deno.test("with a queue, the parts go to the scheduler and the page is free", async () => {
  const store = memoryStore();
  await handleCompanyRequest({
    body: { action: "create", name: "بيت القهوة", field: "كافيه" },
    userId: "user-1",
    store,
    runDepartment: runner,
  });
  let queuedFor = "";
  let ranInline = 0;
  const response = await handleCompanyRequest({
    body: { action: "task", objective: "اعمل خطة تسويق للشهر الجاي" },
    userId: "user-1",
    store,
    runDepartment: async () => {
      ranInline += 1;
      return { content: "x", calls: 1 };
    },
    queueParts: async ({ task }) => {
      queuedFor = task.route.departmentKeys.join(",");
      return task.route.departmentKeys.length;
    },
  });
  assert(response.status === 202, `expected 202, got ${response.status}`);
  const task = response.body.task as CompanyTaskResult;
  assert(task.status === "working", `expected working, got ${task.status}`);
  assert(queuedFor === "marketing", `queued for ${queuedFor}`);
  assert(ranInline === 0, "the department ran inside the request as well as being queued");
  assert(store.tasks.length === 1, "the queued task was not saved");
});

Deno.test("the order is recorded before the parts are queued", async () => {
  const store = memoryStore();
  await handleCompanyRequest({
    body: { action: "create", name: "بيت القهوة", field: "كافيه" },
    userId: "user-1",
    store,
    runDepartment: runner,
  });
  const order: string[] = [];
  const response = await handleCompanyRequest({
    body: { action: "task", objective: "اعمل خطة تسويق للشهر الجاي" },
    userId: "user-1",
    store,
    runDepartment: runner,
    queueParts: async () => {
      order.push("queue");
      return 1;
    },
    writeDaybook: async ({ task }) => {
      order.push(`daybook:${task.status}`);
    },
  });
  assert(response.status === 202, `expected 202, got ${response.status}`);
  assert(
    order.join(",") === "daybook:working,queue",
    `the order was ${order.join(",")}: the record has to exist before the work is queued`,
  );
});

Deno.test("state carries the day book, so the page opens on today", async () => {
  const store = memoryStore();
  const created = await handleCompanyRequest({
    body: { action: "create", name: "بيت القهوة", field: "كافيه" },
    userId: "user-1",
    store,
    runDepartment: runner,
  });
  const company = created.body.company as Company;
  const state = await handleCompanyRequest({
    body: { action: "state" },
    userId: "user-1",
    store,
    runDepartment: runner,
    readDaybook: async () => buildDayView({
      day: "2026-12-13",
      orders: [],
      assignments: [],
      departments: company.departments,
    }),
  });
  const day = state.body.day as { headline: string; idleDesks: unknown[] } | null;
  assert(day, "state returned no day book");
  assert(day.headline === "النهاردة مفيش شغل في الشركة.", `wrong headline: ${day.headline}`);
  assert(day.idleDesks.length === 9, "an empty day should name every desk");
});

Deno.test("an unknown action is refused", async () => {
  const response = await handleCompanyRequest({ body: { action: "delete" }, userId: "user-1", store: memoryStore(), runDepartment: runner });
  assert(response.status === 400, `expected 400, got ${response.status}`);
});

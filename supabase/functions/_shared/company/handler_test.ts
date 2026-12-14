import { buildDayView } from "./daybook.ts";
import { handleCompanyRequest } from "./handler.ts";
import type { CompanyStore, DepartmentRunner } from "./handler.ts";
import { DEFAULT_DAILY_CAP_CREDITS } from "./spend.ts";
import { resumeSchedule, stopSchedule } from "./schedules.ts";
import type { CompanySchedule } from "./schedules.ts";
import { hiredIn } from "./hiring.ts";
import type { Company, CompanyTaskResult } from "./types.ts";

/**
 * The handler is where a page request becomes a company task. These tests run it
 * against a memory store and a scripted department, so what they prove is the
 * rules: no company, no task; a bad name is refused in his words; a task comes
 * back and is remembered; a department that fails is not saved as a finished
 * job; two companies never read each other's work; and a day that cannot pay for
 * an order queues nothing.
 */

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

type MemoryStore = CompanyStore & {
  companies: Company[];
  tasks: CompanyTaskResult[];
  saved: number;
};

function memoryStore(): MemoryStore {
  const companies: Company[] = [];
  const tasks: CompanyTaskResult[] = [];
  const store: MemoryStore = {
    companies,
    tasks,
    saved: 0,
    listCompanies: async () => [...companies].reverse(),
    loadCompany: async (_userId, companyId) =>
      (companyId ? companies.find((company) => company.id === companyId) : companies[companies.length - 1]) ?? null,
    saveCompany: async (_userId, company) => {
      const saved = { ...company, id: company.id || crypto.randomUUID() };
      const at = companies.findIndex((candidate) => candidate.name === saved.name);
      if (at >= 0) companies[at] = saved;
      else companies.push(saved);
      store.saved += 1;
      return saved;
    },
    listTasks: async (_userId, companyId, limit) =>
      tasks.filter((task) => task.companyId === companyId).slice(0, limit),
    saveTask: async (_userId, task) => {
      const at = tasks.findIndex((candidate) => candidate.id === task.id);
      if (at >= 0) tasks[at] = task;
      else tasks.unshift(task);
    },
  };
  return store;
}

/** The company's clock, in memory, with the same rules the table enforces. */
function memorySchedules() {
  const rows: CompanySchedule[] = [];
  return {
    listSchedules: async (_userId: string, companyId: string) => rows.filter((row) => row.companyId === companyId),
    createSchedule: async (input: { userId: string; companyId: string; objective: string; atTime: string }) => {
      const row: CompanySchedule = {
        id: crypto.randomUUID(),
        companyId: input.companyId,
        userId: input.userId,
        objective: input.objective,
        atTime: input.atTime,
        timezone: "Africa/Cairo",
        status: "active",
        stoppedReason: null,
        stoppedAt: null,
        lastRunAt: null,
        lastTaskId: null,
        createdAt: "2026-12-13T12:00:00.000Z",
        updatedAt: "2026-12-13T12:00:00.000Z",
      };
      rows.push(row);
      return row;
    },
    stopSchedule: async (input: { userId: string; schedule: CompanySchedule; reason: unknown; at: string }) => {
      const stopped = stopSchedule(input.schedule, input.reason, input.at);
      const at = rows.findIndex((row) => row.id === stopped.id);
      if (at >= 0) rows[at] = stopped;
      return stopped;
    },
    resumeSchedule: async (input: { userId: string; id: string; at: string }) => {
      const at = rows.findIndex((row) => row.id === input.id);
      if (at >= 0) rows[at] = resumeSchedule(rows[at], input.at);
    },
  };
}

const runner: DepartmentRunner = async () => ({
  content: "خطة الشهر: 3 منشورات في الأسبوع، والقياس على عدد الرسائل.",
  calls: 1,
});

async function createCompany(store: MemoryStore, name = "بيت القهوة", field = "كافيه ومحمصة"): Promise<Company> {
  const created = await handleCompanyRequest({
    body: { action: "create", name, field },
    userId: "user-1",
    store,
    runDepartment: runner,
  });
  assert(created.status === 200, `create failed: ${created.status}`);
  return created.body.company as Company;
}

Deno.test("a company is created, then read back", async () => {
  const store = memoryStore();
  const created = await createCompany(store);
  assert(created.departments.length === 9, "the created company has no departments");
  assert(store.saved === 1, "the company was not saved");

  const state = await handleCompanyRequest({ body: { action: "state" }, userId: "user-1", store, runDepartment: runner });
  assert(state.status === 200, "state failed");
  assert((state.body.company as Company | null)?.name === "بيت القهوة", "the company was not remembered");
  assert(Array.isArray(state.body.tasks) && (state.body.tasks as unknown[]).length === 0, "a new company has tasks");
  assert((state.body.companies as Company[]).length === 1, "the switcher has no company in it");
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
  assert(store.companies.length === 0, "a refused company was saved");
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
  await createCompany(store);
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
  await createCompany(store);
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
  await createCompany(store);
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
  await createCompany(store);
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
  const company = await createCompany(store);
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

Deno.test("two companies: a task goes to the one he named, and each reads only its own", async () => {
  const store = memoryStore();
  const cafe = await createCompany(store, "بيت القهوة", "كافيه ومحمصة");
  const studio = await createCompany(store, "استوديو نور", "تصميم جرافيك");
  assert(cafe.id !== studio.id, "two companies were saved under one id");

  const sent = await handleCompanyRequest({
    body: { action: "task", companyId: studio.id, objective: "صمم لوجو وهوية بصرية" },
    userId: "user-1",
    store,
    runDepartment: runner,
  });
  assert(sent.status === 200, `task failed: ${sent.status}`);
  const task = sent.body.task as CompanyTaskResult;
  assert(task.companyId === studio.id, "the task was saved under the wrong company");

  const cafeState = await handleCompanyRequest({ body: { action: "state", companyId: cafe.id }, userId: "user-1", store, runDepartment: runner });
  const studioState = await handleCompanyRequest({ body: { action: "state", companyId: studio.id }, userId: "user-1", store, runDepartment: runner });
  assert((cafeState.body.tasks as CompanyTaskResult[]).length === 0, "the other company can read this company's task");
  assert((studioState.body.tasks as CompanyTaskResult[]).length === 1, "the company cannot read its own task");
  assert((cafeState.body.companies as Company[]).length === 2, "the switcher does not list both companies");
  assert((cafeState.body.company as Company).name === "بيت القهوة", "state did not open the company it was asked for");
});

Deno.test("a send past the cap returns the refusal and queues nothing", async () => {
  const store = memoryStore();
  const company = await createCompany(store);
  let queued = 0;
  let daybook = 0;
  const response = await handleCompanyRequest({
    body: { action: "task", objective: "اعمل خطة تسويق للشهر الجاي" },
    userId: "user-1",
    store,
    runDepartment: runner,
    queueParts: async () => {
      queued += 1;
      return 1;
    },
    writeDaybook: async () => {
      daybook += 1;
    },
    // The day is already at the cap.
    spentToday: async () => DEFAULT_DAILY_CAP_CREDITS,
  });
  assert(response.status === 402, `expected 402, got ${response.status}`);
  const message = String(response.body.error);
  assert(message.includes(String(DEFAULT_DAILY_CAP_CREDITS)), `the refusal hides the numbers: ${message}`);
  assert(queued === 0, "an order past the cap was queued anyway");
  assert(daybook === 0, "an order past the cap was written to the day book");
  assert(store.tasks.length === 0, "an order past the cap was saved as a task");
  assert((response.body.spend as { cap: number }).cap === DEFAULT_DAILY_CAP_CREDITS, "the refusal does not say the cap");
  assert(company.id.length > 0, "no company");
});

Deno.test("an order that would take the day past the cap is refused before it starts", async () => {
  const store = memoryStore();
  const capped = await createCompany(store);
  // One credit left is not enough for a two-credit part.
  let queued = 0;
  const response = await handleCompanyRequest({
    body: { action: "task", companyId: capped.id, objective: "اعمل خطة تسويق للشهر الجاي" },
    userId: "user-1",
    store,
    runDepartment: runner,
    queueParts: async () => {
      queued += 1;
      return 1;
    },
    spentToday: async () => DEFAULT_DAILY_CAP_CREDITS - 1,
  });
  assert(response.status === 402, `expected 402, got ${response.status}`);
  assert(queued === 0, "an order that would exceed the cap was queued");
});

Deno.test("the cap is one company's, so a company at its cap does not stop another", async () => {
  const store = memoryStore();
  const first = await createCompany(store, "بيت القهوة", "كافيه");
  const second = await createCompany(store, "استوديو نور", "تصميم");
  const spend: Record<string, number> = { [first.id]: DEFAULT_DAILY_CAP_CREDITS, [second.id]: 0 };
  const spentToday = async ({ company }: { company: Company }) => spend[company.id] ?? 0;
  const send = (companyId: string) => handleCompanyRequest({
    body: { action: "task", companyId, objective: "اعمل خطة تسويق للشهر الجاي" },
    userId: "user-1",
    store,
    runDepartment: runner,
    queueParts: async () => 1,
    spentToday,
  });

  const refused = await send(first.id);
  const allowed = await send(second.id);
  assert(refused.status === 402, `the capped company sent anyway: ${refused.status}`);
  assert(allowed.status === 202, `the other company was stopped by a cap that is not its own: ${allowed.status}`);
});

Deno.test("an unknown action is refused", async () => {
  const response = await handleCompanyRequest({ body: { action: "delete" }, userId: "user-1", store: memoryStore(), runDepartment: runner });
  assert(response.status === 400, `expected 400, got ${response.status}`);
});

Deno.test("a schedule keeps the time he typed, and a time that is not a time is refused", async () => {
  const store = memoryStore();
  const company = await createCompany(store);
  const schedules = memorySchedules();

  const made = await handleCompanyRequest({
    body: { action: "schedule.create", companyId: company.id, objective: "ابعت تقرير المبيعات", atTime: "8:05 pm" },
    userId: "user-1",
    store,
    runDepartment: runner,
    schedules,
  });
  assert(made.status === 200, `expected 200, got ${made.status}`);
  assert((made.body.schedule as CompanySchedule).atTime === "20:05", "the time was not stored as a time");

  const bad = await handleCompanyRequest({
    body: { action: "schedule.create", companyId: company.id, objective: "تقرير", atTime: "بكرة الصبح" },
    userId: "user-1",
    store,
    runDepartment: runner,
    schedules,
  });
  assert(bad.status === 400, `expected 400, got ${bad.status}`);
  assert(String(bad.body.error).includes("20:00"), "the refusal does not show him the shape of a time");
});

Deno.test("a schedule cannot be stopped without a reason, and the refusal says so", async () => {
  const store = memoryStore();
  const company = await createCompany(store);
  const schedules = memorySchedules();
  const made = await handleCompanyRequest({
    body: { action: "schedule.create", companyId: company.id, objective: "تقرير", atTime: "20:00" },
    userId: "user-1", store, runDepartment: runner, schedules,
  });
  const scheduleId = (made.body.schedule as CompanySchedule).id;

  const refused = await handleCompanyRequest({
    body: { action: "schedule.stop", companyId: company.id, scheduleId, reason: "   " },
    userId: "user-1", store, runDepartment: runner, schedules,
  });
  assert(refused.status === 400, `a silent stop was accepted: ${refused.status}`);
  assert(String(refused.body.error).includes("السبب"), "the refusal does not ask for the reason");

  const state = await handleCompanyRequest({
    body: { action: "state", companyId: company.id }, userId: "user-1", store, runDepartment: runner, schedules,
  });
  const row = (state.body.schedules as CompanySchedule[])[0];
  assert(row.status === "active", "a refused stop stopped the schedule anyway");
});

Deno.test("a stopped schedule carries the reason, and running again clears it", async () => {
  const store = memoryStore();
  const company = await createCompany(store);
  const schedules = memorySchedules();
  const made = await handleCompanyRequest({
    body: { action: "schedule.create", companyId: company.id, objective: "تقرير", atTime: "20:00" },
    userId: "user-1", store, runDepartment: runner, schedules,
  });
  const scheduleId = (made.body.schedule as CompanySchedule).id;

  const stopped = await handleCompanyRequest({
    body: { action: "schedule.stop", companyId: company.id, scheduleId, reason: "سقف الصرف خلص" },
    userId: "user-1", store, runDepartment: runner, schedules,
  });
  assert(stopped.status === 200, `expected 200, got ${stopped.status}`);
  assert((stopped.body.schedule as CompanySchedule).stoppedReason === "سقف الصرف خلص", "the reason was lost");

  const resumed = await handleCompanyRequest({
    body: { action: "schedule.resume", companyId: company.id, scheduleId },
    userId: "user-1", store, runDepartment: runner, schedules,
  });
  assert(resumed.status === 200, `expected 200, got ${resumed.status}`);
  const state = await handleCompanyRequest({
    body: { action: "state", companyId: company.id }, userId: "user-1", store, runDepartment: runner, schedules,
  });
  const row = (state.body.schedules as CompanySchedule[])[0];
  assert(row.status === "active" && row.stoppedReason === null, "a restarted schedule still carries its stop");
});

Deno.test("one company cannot stop the other company's schedule", async () => {
  const store = memoryStore();
  const cafe = await createCompany(store, "بيت القهوة", "كافيه");
  const studio = await createCompany(store, "استوديو نور", "تصميم");
  const schedules = memorySchedules();
  const made = await handleCompanyRequest({
    body: { action: "schedule.create", companyId: cafe.id, objective: "تقرير", atTime: "20:00" },
    userId: "user-1", store, runDepartment: runner, schedules,
  });
  const scheduleId = (made.body.schedule as CompanySchedule).id;

  const crossed = await handleCompanyRequest({
    body: { action: "schedule.stop", companyId: studio.id, scheduleId, reason: "عايز أوقفه" },
    userId: "user-1", store, runDepartment: runner, schedules,
  });
  assert(crossed.status === 404, `another company's schedule was reachable: ${crossed.status}`);
  const state = await handleCompanyRequest({
    body: { action: "state", companyId: cafe.id }, userId: "user-1", store, runDepartment: runner, schedules,
  });
  assert((state.body.schedules as CompanySchedule[])[0].status === "active", "the cafe's schedule was stopped from the studio");
});

Deno.test("hiring: suggestions come for the desk he named, and a desk that does not exist is refused", async () => {
  const store = memoryStore();
  const company = await createCompany(store);
  const good = await handleCompanyRequest({
    body: { action: "hiring.suggest", companyId: company.id, departmentKey: "design", count: 2 },
    userId: "user-1", store, runDepartment: runner,
  });
  assert(good.status === 200, `expected 200, got ${good.status}`);
  const suggestions = good.body.suggestions as Array<{ departmentKey: string; name: string }>;
  assert(suggestions.length === 2, `asked for 2, got ${suggestions.length}`);
  assert(suggestions.every((person) => person.departmentKey === "design"), "a suggestion left the desk it was asked for");

  const bad = await handleCompanyRequest({
    body: { action: "hiring.suggest", companyId: company.id, departmentKey: "kitchen" },
    userId: "user-1", store, runDepartment: runner,
  });
  assert(bad.status === 400, `an unknown desk was accepted: ${bad.status}`);
});

Deno.test("hiring: a hire is saved on his company, and the other company never sees it", async () => {
  const store = memoryStore();
  const cafe = await createCompany(store, "بيت القهوة", "كافيه");
  const studio = await createCompany(store, "استوديو نور", "تصميم");
  const hired = await handleCompanyRequest({
    body: { action: "hiring.hire", companyId: cafe.id, employee: { name: "هبة", role: "مسؤول محتوى", departmentKey: "marketing" } },
    userId: "user-1", store, runDepartment: runner,
  });
  assert(hired.status === 200, `expected 200, got ${hired.status}`);
  assert(hiredIn(hired.body.company as Company).length === 1, "the hire was not saved");

  const cafeState = await handleCompanyRequest({ body: { action: "state", companyId: cafe.id }, userId: "user-1", store, runDepartment: runner });
  const studioState = await handleCompanyRequest({ body: { action: "state", companyId: studio.id }, userId: "user-1", store, runDepartment: runner });
  assert(hiredIn(cafeState.body.company as Company).length === 1, "the cafe lost its hire on the next read");
  assert(hiredIn(studioState.body.company as Company).length === 0, "the studio can see the cafe's hire");
});

Deno.test("hiring: a skill goes to a hire in this company, and nowhere else", async () => {
  const store = memoryStore();
  const cafe = await createCompany(store, "بيت القهوة", "كافيه");
  const studio = await createCompany(store, "استوديو نور", "تصميم");
  const cafeHired = await handleCompanyRequest({
    body: { action: "hiring.hire", companyId: cafe.id, employee: { name: "هبة", departmentKey: "marketing" } },
    userId: "user-1", store, runDepartment: runner,
  });
  const employeeId = hiredIn(cafeHired.body.company as Company)[0].id;

  const added = await handleCompanyRequest({
    body: { action: "hiring.skill", companyId: cafe.id, employeeId, skill: "content.plan_month" },
    userId: "user-1", store, runDepartment: runner,
  });
  assert(added.status === 200, `expected 200, got ${added.status}`);
  assert(hiredIn(added.body.company as Company)[0].skills.includes("content.plan_month"), "the skill was not saved");

  const crossed = await handleCompanyRequest({
    body: { action: "hiring.skill", companyId: studio.id, employeeId, skill: "design.social_post" },
    userId: "user-1", store, runDepartment: runner,
  });
  assert(crossed.status === 400, `another company's employee was reachable: ${crossed.status}`);
});

Deno.test("a triaged request is written down before the division runs, so the screen can show it", async () => {
  const store = memoryStore();
  await handleCompanyRequest({
    body: { action: "create", name: "بيت القهوة", field: "كافيه ومحمصة" },
    userId: "user-1", store, runDepartment: runner,
  });
  const written: string[] = [];
  // A division that never answers: the order still has to exist.
  const hanging: DepartmentRunner = () => new Promise(() => {});
  const pending = handleCompanyRequest({
    body: { action: "task", objective: "اعمل حاجة كويسة للشركة" },
    userId: "user-1", store, runDepartment: hanging,
    now: () => "2026-12-14T00:46:00.000Z",
    writeDaybook: async ({ task }) => { written.push(task.id); },
  });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert(written.length >= 1, `the order was not written before the run: ${written.length}`);
  assert(store.tasks.length === 1, `the task was not saved before the run: ${store.tasks.length}`);
  assert(store.tasks[0].status === "triage", `a triaged order was saved as ${store.tasks[0].status}`);
  void pending;
});

Deno.test("a division that fails leaves an order with a reason, not a hole", async () => {
  const store = memoryStore();
  await handleCompanyRequest({
    body: { action: "create", name: "بيت القهوة", field: "كافيه ومحمصة" },
    userId: "user-1", store, runDepartment: runner,
  });
  const written: string[] = [];
  const response = await handleCompanyRequest({
    body: { action: "task", objective: "اعمل حاجة كويسة للشركة" },
    userId: "user-1", store,
    runDepartment: async () => { throw new Error("the division fell over"); },
    now: () => "2026-12-14T00:46:00.000Z",
    writeDaybook: async ({ task }) => { written.push(task.id); },
  });
  assert(written.length >= 1, "a failed division left no order behind");
  assert(store.tasks.length === 1, `expected one order, got ${store.tasks.length}`);
  const saved = store.tasks[0];
  assert(saved.status !== "done", `a failed division was saved as ${saved.status}`);
  // Whatever went wrong, the order carries a reason a person can read: either the
  // division's own failure line or the router's reason for taking it to the manager.
  const said = `${saved.answer ?? ""} ${(saved.route as { reason?: string }).reason ?? ""}`;
  assert(said.trim().length > 10, `the order carries no reason: ${JSON.stringify(saved).slice(0, 200)}`);
  assert(response.status >= 200, "the request produced no response at all");
});

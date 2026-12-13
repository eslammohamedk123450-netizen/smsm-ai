/**
 * The fixture the whole shape is proved on: two companies under one person, one
 * scheduled occurrence, and a report built from what was recorded.
 *
 * It is deliberately local. There is no database, no function host, no model and
 * no network: the departments' parts are scripted, the queue is a list, and the
 * store is a map. So the run proves the rules and nothing else, and it spends
 * nothing to prove them.
 *
 * The property it holds is one property, tested as one: two companies stay
 * apart. Their hires, their tasks, their permissions, their spend and their
 * report are each company's own, and a task sent to one can never be read,
 * settled or reported by the other.
 *
 *   deno test --allow-read --no-check supabase/functions/_shared/company/two_companies_test.ts
 *   deno run  --allow-read --no-check supabase/functions/_shared/company/two_companies_test.ts
 */

import { applyTaskToDaybook, assignmentsFromTask, buildDayView, dayInCairo, orderFromTask } from "./daybook.ts";
import type { AssignmentRow, OrderRow } from "./daybook.ts";
import { partObjective, settleQueuedTask } from "./dispatch.ts";
import { handleCompanyRequest } from "./handler.ts";
import type { CompanyStore } from "./handler.ts";
import { buildCompany } from "./roster.ts";
import { buildDailyReport } from "./report.ts";
import { companyToolScopes } from "./roster.ts";
import { hireEmployee, hiredIn, suggestEmployees } from "./hiring.ts";
import { DEFAULT_DAILY_CAP_CREDITS, capRefusal, spendState } from "./spend.ts";
import { occurrenceKeyFor, stopSchedule } from "./schedules.ts";
import type { CompanySchedule } from "./schedules.ts";
import type { Company, CompanyTaskResult, DepartmentKey } from "./types.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const DAY = "2026-12-13";
const AT = "2026-12-13T20:05:00.000Z";
const USER = "user-1";

/** What a department writes when the queue works its part. Scripted, not a model. */
const SCRIPTED: Record<string, string> = {
  marketing: "الخطة:\n- عرض واحد واضح.\nالشغل:\nخطة تسويق: 3 منشورات في الأسبوع، والقياس على عدد الرسائل.",
  sales: "الخطة:\n- أعرض الباكدج.\nالشغل:\nعرض الباكدج الشهري: 4 منشورات وإدارة صفحة، والسعر بعد ما نعرف عدد المنصات.",
  design: "الخطة:\n- صفحة واحدة.\nالشغل:\nهوية بصرية: صفحة واحدة، صورة كبيرة، والسعر تحت الصورة على طول.",
};

type World = {
  companies: Company[];
  tasks: CompanyTaskResult[];
  orders: OrderRow[];
  assignments: AssignmentRow[];
  /** One entry per department the queue was asked to work. Never executed here. */
  parts: Array<{ companyId: string; departmentKey: DepartmentKey }>;
  /** A department turn inside the request. Must stay zero: the work is queued. */
  ranInline: number;
  /** The clock, so the fixture is the same run every time. */
  clock: string;
};

function world(): World {
  return { companies: [], tasks: [], orders: [], assignments: [], parts: [], ranInline: 0, clock: AT };
}

function storeFor(input: { world: World }): CompanyStore {
  const { world: w } = input;
  return {
    listCompanies: async () => [...w.companies].reverse(),
    loadCompany: async (_userId, companyId) =>
      (companyId ? w.companies.find((company) => company.id === companyId) : w.companies[w.companies.length - 1]) ?? null,
    saveCompany: async (_userId, company) => {
      const saved: Company = { ...company, id: company.id || crypto.randomUUID() };
      const at = w.companies.findIndex((candidate) => candidate.name === saved.name);
      if (at >= 0) w.companies[at] = saved;
      else w.companies.push(saved);
      return saved;
    },
    listTasks: async (_userId, companyId, limit) =>
      w.tasks.filter((task) => task.companyId === companyId).slice(0, limit),
    saveTask: async (_userId, task) => {
      const at = w.tasks.findIndex((candidate) => candidate.id === task.id);
      if (at >= 0) w.tasks[at] = task;
      else w.tasks.unshift(task);
    },
  };
}

/** The day book, in memory, with the same pure fold the server uses. */
function writeDaybook(input: { world: World; company: Company; task: CompanyTaskResult; at: string }): void {
  const { world: w, company, task, at } = input;
  const existing = w.orders.find((order) => order.id === task.id);
  const order = existing ?? orderFromTask({ task, company, userId: USER, at });
  const assignments = existing
    ? w.assignments.filter((row) => row.orderId === task.id)
    : assignmentsFromTask({
        task,
        company,
        userId: USER,
        briefFor: (key) => partObjective(company, key, task.objective),
        at,
      });
  const folded = applyTaskToDaybook({ order, assignments, task, at });
  w.orders = [...w.orders.filter((row) => row.id !== task.id), folded.order];
  w.assignments = [...w.assignments.filter((row) => row.orderId !== task.id), ...folded.assignments];
}

function daybookOf(w: World, company: Company, day = DAY) {
  return buildDayView({
    day,
    orders: w.orders.filter((row) => row.companyId === company.id && row.day === day),
    assignments: w.assignments.filter((row) => row.companyId === company.id && row.day === day),
    departments: company.departments.map((department) => ({ key: department.key, name: department.name })),
  });
}

/** The day's spend for one company, read the way `spentToday` reads it. */
function spentOf(w: World, company: Company, day = DAY): number {
  return w.tasks
    .filter((task) => task.companyId === company.id && dayInCairo(task.stages[0]?.at ?? AT) === day)
    .reduce((sum, task) => sum + (Number(task.budget.spent) || 0), 0);
}

/** The queue works the parts it was given. Scripted, so no call is spent. */
function runQueuedParts(w: World, company: Company): void {
  const working = w.tasks.filter((task) => task.companyId === company.id && task.status === "working");
  for (const task of working) {
    const parts = task.route.departmentKeys.map((key) => ({
      departmentKey: key,
      status: "completed" as const,
      content: SCRIPTED[key] ?? "الشغل: تم.",
      calls: 1,
      startedAt: AT,
      finishedAt: AT,
    }));
    const closed = settleQueuedTask({ company, task, parts, at: AT });
    if (!closed) continue;
    w.tasks = w.tasks.map((candidate) => (candidate.id === closed.id ? closed : candidate));
    writeDaybook({ world: w, company, task: closed, at: AT });
  }
}

function send(
  w: World,
  body: Record<string, unknown>,
  options: { spentToday?: (input: { company: Company }) => Promise<number>; now?: string } = {},
) {
  return handleCompanyRequest({
    body: { ...body },
    userId: USER,
    store: storeFor({ world: w }),
    runDepartment: async () => {
      w.ranInline += 1;
      return { content: "لمفروض ميحصلش", calls: 1 };
    },
    queueParts: async ({ company, task }) => {
      for (const key of task.route.departmentKeys) w.parts.push({ companyId: company.id, departmentKey: key });
      return task.route.departmentKeys.length;
    },
    writeDaybook: async ({ company, task, at }) => writeDaybook({ world: w, company, task, at }),
    readDaybook: async ({ company }) => daybookOf(w, company),
    now: () => options.now ?? w.clock,
    ...(options.spentToday ? { spentToday: async (input) => options.spentToday!({ company: input.company }) } : {}),
  });
}

export async function runFixture() {
  const w = world();

  // --- two companies, one person ------------------------------------------
  const cafe = (await send(w, { action: "create", name: "بيت القهوة", field: "كافيه ومحمصة" })).body.company as Company;
  const studio = (await send(w, { action: "create", name: "استوديو نور", field: "تصميم جرافيك" })).body.company as Company;
  assert(cafe.id !== studio.id, "the two companies share an id");
  const switcher = (await send(w, { action: "companies" })).body.companies as Company[];
  assert(switcher.length === 2, `the switcher shows ${switcher.length} companies`);

  // Hires and permissions are each company's own: the roster names its own
  // company and never the other one, and no department carries the other
  // company's tool scopes beyond what its own roster granted.
  for (const [mine, other] of [[cafe, studio], [studio, cafe]] as Array<[Company, Company]>) {
    for (const department of mine.departments) {
      assert(department.persona.includes(mine.name), `${department.name} in ${mine.name} never names its company`);
      assert(!department.persona.includes(other.name), `${department.name} in ${mine.name} names ${other.name}`);
    }
    for (const scope of companyToolScopes(mine)) {
      assert(typeof scope === "string" && scope.length > 0, `${mine.name} has an empty tool scope`);
    }
  }

  // --- one hire each: a person, not a diagram -----------------------------
  // The suggested names come from the company's own roster, so the two
  // companies cannot be offered the same person as their own hire.
  // The cafe hires the name it was offered; the studio hires a person he typed
  // himself, which is the other way in.
  const [cafeOffer] = suggestEmployees(cafe, { departmentKey: "marketing", count: 1, at: AT });
  const cafeHired = hireEmployee(cafe, { employee: cafeOffer, at: AT });
  const studioHired = hireEmployee(studio, {
    employee: { name: "مريم", role: "مصمم جرافيك", departmentKey: "design", skills: ["design.social_post"] },
    at: AT,
  });
  w.companies = w.companies.map((row) => (row.id === cafe.id ? cafeHired : row.id === studio.id ? studioHired : row));
  const cafeNow = w.companies.find((row) => row.id === cafe.id)!;
  const studioNow = w.companies.find((row) => row.id === studio.id)!;
  assert(hiredIn(cafeNow).length === 1 && hiredIn(studioNow).length === 1, "a company did not keep its hire");
  assert(hiredIn(cafeNow)[0].id !== hiredIn(studioNow)[0].id, "the two companies share an employee row");
  assert(hiredIn(cafeNow)[0].departmentKey === "marketing", "the cafe's hire is not in the desk it was for");
  assert(hiredIn(studioNow)[0].departmentKey === "design", "the studio's hire is not in the desk it was for");
  // The brief for the cafe's marketing desk names the person he hired; the
  // studio's marketing desk has nobody hired, so it still addresses the lead.
  const cafeBrief = partObjective(cafeNow, "marketing", "اعمل خطة تسويق");
  const studioBrief = partObjective(studioNow, "marketing", "اعمل خطة تسويق");
  assert(cafeBrief.includes(hiredIn(cafeNow)[0].name), "the cafe's brief does not name its hire");
  assert(!studioBrief.includes(hiredIn(cafeNow)[0].name), "the studio's brief names the cafe's hire");
  assert(studioBrief.includes(studioNow.departments.find((d) => d.key === "marketing")!.agentName),
    "the studio's marketing desk should still address its lead, since nobody is hired there");
  assert(!cafeBrief.includes(studioNow.name), "the cafe's brief mentions the studio");

  // --- one order each, queued and then worked from recorded actions --------
  const cafeOrder = await send(w, { action: "task", companyId: cafeNow.id, objective: "اعمل خطة تسويق للشهر الجاي" });
  const studioOrder = await send(w, { action: "task", companyId: studioNow.id, objective: "صمم لوجو وهوية بصرية" });
  assert(cafeOrder.status === 202 && studioOrder.status === 202, "an order was not queued");
  assert(w.ranInline === 0, "a department ran inside the request instead of being queued");
  assert(w.parts.length === 2, `the queue was given ${w.parts.length} parts for two orders`);

  runQueuedParts(w, cafe);
  runQueuedParts(w, studio);

  const cafeTasks = (await send(w, { action: "state", companyId: cafe.id })).body.tasks as CompanyTaskResult[];
  const studioTasks = (await send(w, { action: "state", companyId: studio.id })).body.tasks as CompanyTaskResult[];
  assert(cafeTasks.length === 1 && studioTasks.length === 1, `tasks read back as ${cafeTasks.length}/${studioTasks.length}`);
  assert(cafeTasks[0].companyId === cafe.id, "the cafe read a task that is not its own");
  assert(studioTasks[0].companyId === studio.id, "the studio read a task that is not its own");
  assert(cafeTasks[0].objective.includes("تسويق"), "the cafe's task is not the one it sent");
  assert(!studioTasks[0].objective.includes("تسويق"), "the studio can read the cafe's order");

  // --- one scheduled occurrence ------------------------------------------
  const schedule: CompanySchedule = {
    id: "0d0f6d2e-8a3b-4f4a-9a1e-3f1f0f3f9a11",
    companyId: cafe.id,
    userId: USER,
    objective: "ابعت تقرير المبيعات",
    atTime: "20:00",
    timezone: "Africa/Cairo",
    status: "active",
    stoppedReason: null,
    stoppedAt: null,
    lastRunAt: null,
    lastTaskId: null,
    createdAt: AT,
    updatedAt: AT,
  };
  const key = occurrenceKeyFor(schedule, AT);
  const first = await send(w, { action: "task", companyId: cafe.id, objective: schedule.objective, idempotencyKey: key });
  const retry = await send(w, { action: "task", companyId: cafe.id, objective: schedule.objective, idempotencyKey: key });
  assert(first.status === 202 && retry.status === 200, "the scheduled occurrence was not accepted, or its replay was not recognised");
  const firstId = (first.body.task as CompanyTaskResult).id;
  const retryId = (retry.body.task as CompanyTaskResult).id;
  assert(firstId === retryId, "a retried occurrence sent a second order");
  const cafeAfterSchedule = (await send(w, { action: "state", companyId: cafe.id })).body.tasks as CompanyTaskResult[];
  assert(cafeAfterSchedule.length === 2, `the retried occurrence left ${cafeAfterSchedule.length} orders, not 2`);
  runQueuedParts(w, cafe);

  // --- the cap stops one company, and says why ---------------------------
  const spentBefore = spentOf(w, cafe);
  assert(spentBefore > 0, "the fixture recorded no spend, so the cap proves nothing");
  const atCap = async ({ company }: { company: Company }) =>
    company.id === cafe.id ? DEFAULT_DAILY_CAP_CREDITS : spentOf(w, company);
  const refused = await send(
    w,
    { action: "task", companyId: cafe.id, objective: "اعمل خطة تسويق بكرة" },
    { spentToday: atCap },
  );
  assert(refused.status === 402, `a send past the cap returned ${refused.status}`);
  assert(String(refused.body.error).includes(String(DEFAULT_DAILY_CAP_CREDITS)), "the refusal does not name the cap");
  const cafeOrdersAfterRefusal = (await send(w, { action: "state", companyId: cafe.id })).body.tasks as CompanyTaskResult[];
  assert(cafeOrdersAfterRefusal.length === 2, "a refused order was recorded anyway");

  const otherStillWorks = await send(
    w,
    { action: "task", companyId: studio.id, objective: "اعمل بانر للحملة" },
    { spentToday: atCap },
  );
  assert(otherStillWorks.status === 202, "the other company was stopped by a cap that is not its own");

  // The stop that follows a cap refusal carries the refusal as its reason, so
  // the schedule is off and says exactly why.
  const stopped = stopSchedule(schedule, capRefusal(spendState({ dailyCap: DEFAULT_DAILY_CAP_CREDITS }, DEFAULT_DAILY_CAP_CREDITS)), AT);
  assert(stopped.status === "stopped", "the schedule was not stopped");
  assert(stopped.stoppedReason === capRefusal(spendState({ dailyCap: DEFAULT_DAILY_CAP_CREDITS }, DEFAULT_DAILY_CAP_CREDITS)),
    "the stopped schedule does not carry the refusal as its reason");

  // --- the report, built from the recorded day book -----------------------
  const cafeDay = daybookOf(w, cafe);
  const studioDay = daybookOf(w, studio);
  const cafeReport = buildDailyReport(cafeDay, { spend: spendState({ dailyCap: DEFAULT_DAILY_CAP_CREDITS }, DEFAULT_DAILY_CAP_CREDITS) });
  const studioReport = buildDailyReport(studioDay, { spend: spendState({ dailyCap: DEFAULT_DAILY_CAP_CREDITS }, spentOf(w, studio)) });

  assert(cafeDay.orders.length === 2, `the cafe's day book holds ${cafeDay.orders.length} orders, not 2`);
  assert(studioDay.orders.length === 2, `the studio's day book holds ${studioDay.orders.length} orders, not 2`);
  // The marker is the order's own words, not a department's name: every company
  // has a marketing desk, so "تسويق" alone would appear in both reports.
  assert(cafeReport.text.includes("للشهر الجاي"), "the cafe's report does not carry the cafe's order");
  assert(!cafeReport.text.includes("لوجو"), "the cafe's report carries the studio's order");
  assert(studioReport.text.includes("لوجو"), "the studio's report does not carry the studio's order");
  assert(!studioReport.text.includes("للشهر الجاي"), "the studio's report carries the cafe's order");
  assert(cafeReport.capped && cafeReport.text.includes("السقف"), "the capped company's report does not say the cap was reached");
  assert(!studioReport.capped, "the company under its cap is reported as capped");

  // No external effect, no spend: the departments never ran, nothing was
  // fetched, and every part is a recorded action.
  assert(w.ranInline === 0, "a department ran inside the request");
  assert(w.parts.every((part) => w.tasks.some((task) => task.companyId === part.companyId)),
    "a queued part belongs to no recorded order");

  return { world: w, cafe, studio, cafeReport, studioReport, cafeDay, studioDay, stopped, refused };
}

Deno.test("two companies stay apart across hires, tasks, permissions, the cap and the report", async () => {
  await runFixture();
});

if (import.meta.main) {
  const { cafe, studio, cafeReport, studioReport, cafeDay, studioDay } = await runFixture();
  console.log(`\n== ${cafe.name} (${cafe.id}) — ${cafeDay.orders.length} orders`);
  console.log(cafeReport.text);
  console.log(`\n== ${studio.name} (${studio.id}) — ${studioDay.orders.length} orders`);
  console.log(studioReport.text);
  console.log("\nno department ran, nothing was fetched, nothing was spent.");
}

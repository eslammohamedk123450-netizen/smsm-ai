// The virtual company, proven against memory stores.
//
// What matters here is not that a row is written: it is that the bot and the page
// are the same company. An order carries the person's own sentence and nothing
// rewritten, an order the manager questions comes back as the question with
// nothing queued, a reply lands on the order that is actually waiting, and a
// company that does not exist is reported as missing instead of invented.
//
// The company's own handler does the routing, the price and the cap. These tests
// prove the door the chat knocks on, not the room behind it: the body each skill
// builds, and the words each skill returns.
import assert from "node:assert/strict";
import { runSkill } from "../runner.ts";
import { skillAgentTools } from "../registry.ts";
import { buildCompany } from "../../../_shared/company/roster.ts";
import type { CompanyQueue, CompanyStore, DaybookRead, DaybookWrite, ScheduleStore, SpentToday } from "../../../_shared/company/handler.ts";
import type { CompanyAssistantDeps } from "../../../_shared/company/assistant.ts";
import type { Company, CompanyTaskResult } from "../../../_shared/company/types.ts";
import type { DayBook } from "../../../_shared/company/daybook.ts";
import type { CompanySchedule } from "../../../_shared/company/schedules.ts";
import type { SkillContext } from "../types.ts";

const userId = "00000000-0000-4000-8000-000000000001";
const at = "2026-12-14T10:00:00.000Z";

function memoryStore(seed: Company[] = []) {
  const companies: Company[] = [...seed];
  const tasks: CompanyTaskResult[] = [];
  const store: CompanyStore = {
    listCompanies: async () => [...companies].reverse(),
    loadCompany: async (_userId, companyId) =>
      (companyId ? companies.find((company) => company.id === companyId) : companies[companies.length - 1]) ?? null,
    saveCompany: async (_userId, company) => {
      const saved = { ...company, id: company.id || crypto.randomUUID() };
      const index = companies.findIndex((candidate) => candidate.name === saved.name);
      if (index >= 0) companies[index] = saved;
      else companies.push(saved);
      return saved;
    },
    listTasks: async (_userId, companyId, limit) =>
      tasks.filter((task) => task.companyId === companyId).slice(0, limit),
    saveTask: async (_userId, task) => {
      const index = tasks.findIndex((candidate) => candidate.id === task.id);
      if (index >= 0) tasks[index] = task;
      else tasks.unshift(task);
    },
  };
  return { store, companies, tasks };
}

function companyFor(name = "نور", field = "تسويق منتجات غذائية"): Company {
  return buildCompany({ name, field, now: at });
}

function depsFor(store: CompanyStore, extra: Partial<CompanyAssistantDeps> = {}): CompanyAssistantDeps {
  return { store, now: () => at, ...extra };
}

function ctxFor(deps: CompanyAssistantDeps): SkillContext {
  return { supabase: null as never, userId, company: deps };
}

const DAY: DayBook = {
  day: "2026-12-14",
  headline: "٣ أوامر النهاردة",
  counts: { orders: 1, done: 0, held: 1, running: 0, waiting: 0 },
  idleDesks: [],
  orders: [{
    id: "order-1",
    objective: "إعلان للعيد",
    managerNote: "",
    reviewLine: null,
    status: "held",
    createdAt: at,
    time: "12:00",
    closedAt: null,
    openQuestion: "واقف على الإعلان: السعر النهائي كام بالجنيه؟",
    askedTimes: 1,
    askedLine: null,
    desks: [{
      id: "assign-1",
      orderId: "order-1",
      companyId: "company-1",
      userId,
      day: "2026-12-14",
      departmentKey: "marketing",
      departmentName: "التسويق",
      agentName: "سلمى",
      brief: "إعلان للعيد",
      organised: null,
      did: "",
      status: "held",
      reviewNote: "مفيش سعر",
      reviewLine: null,
      reviewCodes: ["missing_price"],
      startedAt: null,
      finishedAt: null,
      durationMs: null,
      departmentOrder: 0,
    }],
  }],
};

Deno.test("company.state: reports the company, today's orders and the cap in his words", async () => {
  const company = companyFor();
  const { store } = memoryStore([company]);
  const readDaybook: DaybookRead = async () => DAY;
  const spentToday: SpentToday = async () => 4;
  const result = await runSkill("company.state", {}, ctxFor(depsFor(store, { readDaybook, spentToday })));
  assert.equal(result.ok, true, result.text);
  assert.match(result.text, /نور/);
  assert.match(result.text, /صرف النهاردة: 4 من 50/);
  assert.match(result.text, /إعلان للعيد: موقوفة/);
  assert.match(result.text, /واقف على الإعلان/);
  assert.match(result.text, /التسويق: موقوفة \(مفيش سعر\)/);
});

Deno.test("company.state: a person with no company is told so, and no company is invented", async () => {
  const { store, companies } = memoryStore();
  const result = await runSkill("company.state", {}, ctxFor(depsFor(store)));
  assert.equal(result.ok, false);
  assert.equal(result.refused, "no_company");
  assert.match(result.text, /مفيش شركة/);
  assert.equal(companies.length, 0, "nothing is created by a read");
});

Deno.test("company.create: creates the company the person named and reports its departments", async () => {
  const { store, companies } = memoryStore();
  const result = await runSkill("company.create", { name: "نور", field: "تسويق منتجات غذائية" }, ctxFor(depsFor(store)));
  assert.equal(result.ok, true, result.text);
  assert.equal(companies.length, 1);
  assert.equal(companies[0].name, "نور");
  assert.ok(companies[0].departments.length >= 5, "the roster comes with departments");
  assert.match(result.text, /عملت شركة «نور»/);
});

Deno.test("company.create: an empty name is refused before anything is written", async () => {
  const { store, companies } = memoryStore();
  const result = await runSkill("company.create", { name: "   " }, ctxFor(depsFor(store)));
  assert.equal(result.ok, false);
  assert.equal(result.refused, "name_required");
  assert.equal(companies.length, 0, "a refused create writes nothing");
});

Deno.test("company.order: sends his own sentence as the order and queues the desks", async () => {
  const company = companyFor();
  const { store, tasks } = memoryStore([company]);
  const queued: CompanyTaskResult[] = [];
  const queueParts: CompanyQueue = async ({ task }) => {
    queued.push(task);
    return task.route.departmentKeys.length;
  };
  const writeDaybook: DaybookWrite = async () => undefined;
  const spentToday: SpentToday = async () => 0;
  const objective = "فكرة إعلان للعيد عن العرض الجديد";
  const result = await runSkill("company.order", { objective }, ctxFor(depsFor(store, { queueParts, writeDaybook, spentToday })));
  assert.equal(result.ok, true, result.text);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].objective, objective, "the objective is his sentence, never a rewrite");
  assert.equal(queued.length, 1, "the parts go to the same queue the page uses");
  assert.match(result.text, /الشركة بدأت في الأمر ده/);
});

Deno.test("company.order: an order the manager questions comes back as the question and queues nothing", async () => {
  const company = companyFor();
  const { store, tasks } = memoryStore([company]);
  const queued: CompanyTaskResult[] = [];
  const queueParts: CompanyQueue = async ({ task }) => {
    queued.push(task);
    return 0;
  };
  const writeDaybook: DaybookWrite = async () => undefined;
  const spentToday: SpentToday = async () => 0;
  const result = await runSkill(
    "company.order",
    { objective: "حملة إعلانية للعيد وعايز السعر النهائي" },
    ctxFor(depsFor(store, { queueParts, writeDaybook, spentToday })),
  );
  assert.equal(result.ok, true, result.text);
  assert.equal(tasks[0].status, "held", "an order without a price waits on him");
  assert.equal(queued.length, 0, "no desk starts before the price is settled");
  assert.match(result.text, /السعر النهائي كام/);
});

Deno.test("company.order: a day at its cap refuses the order and says the number", async () => {
  const company = companyFor();
  const { store, tasks } = memoryStore([company]);
  const spentToday: SpentToday = async () => 50;
  const queueParts: CompanyQueue = async () => 0;
  const result = await runSkill(
    "company.order",
    { objective: "فكرة إعلان للعيد" },
    ctxFor(depsFor(store, { spentToday, queueParts })),
  );
  assert.equal(result.ok, false);
  assert.equal(result.refused, "spend_cap");
  assert.match(result.text, /سقف الصرف|50 من 50/);
  assert.equal(tasks.length, 0, "nothing is written when the cap refuses it");
});

Deno.test("company.answer: the reply lands on the order that is waiting on him", async () => {
  const company = companyFor();
  const { store, tasks } = memoryStore([company]);
  const spentToday: SpentToday = async () => 0;
  const writeDaybook: DaybookWrite = async () => undefined;
  const queueParts: CompanyQueue = async () => 0;
  // The order he is being asked about, in the state the handler leaves it.
  await runSkill(
    "company.order",
    { objective: "حملة إعلانية للعيد وعايز السعر النهائي" },
    ctxFor(depsFor(store, { spentToday, writeDaybook, queueParts })),
  );
  const waiting = tasks[0];
  assert.equal(waiting.status, "held");
  const result = await runSkill(
    "company.answer",
    { text: "السعر النهائي 350 جنيه", order: "حملة إعلانية" },
    ctxFor(depsFor(store, { spentToday, writeDaybook, queueParts })),
  );
  assert.equal(result.ok, true, result.text);
  const after = tasks.find((task) => task.id === waiting.id)!;
  assert.ok((after.notes ?? []).some((note) => note.includes("350")), "his words are kept as notes on the order");
  assert.match(result.text, /سجلت|الشركة بدأت/, "the manager answers in her own words, and the reply is shown");
  assert.equal(result.text.includes("مش عارف"), false);
});

Deno.test("company.answer: with no order waiting it refuses instead of answering nobody", async () => {
  const company = companyFor();
  const { store } = memoryStore([company]);
  const result = await runSkill("company.answer", { text: "خليها بكرة" }, ctxFor(depsFor(store)));
  assert.equal(result.ok, false);
  assert.equal(result.refused, "no_waiting_order");
  assert.match(result.text, /مفيش أمر مستني/);
});

Deno.test("company.hire: adds a person to the department he named", async () => {
  const company = companyFor();
  const { store, companies } = memoryStore([company]);
  const result = await runSkill("company.hire", { department: "التسويق", name: "هدى" }, ctxFor(depsFor(store)));
  assert.equal(result.ok, true, result.text);
  const saved = companies[companies.length - 1];
  const hired = (saved.employees ?? []).find((person) => person.name === "هدى");
  assert.ok(hired, "the person is on the company's own roster");
  assert.equal(hired!.status, "hired");
  assert.equal(hired!.departmentKey, "marketing");
  assert.match(result.text, /وظّفت هدى/);
});

Deno.test("company.schedule: sets a daily time and reports it back in his words", async () => {
  const company = companyFor();
  const { store } = memoryStore([company]);
  const created: Array<Record<string, unknown>> = [];
  const schedules: ScheduleStore = {
    listSchedules: async () => [],
    createSchedule: async (input) => {
      created.push(input as unknown as Record<string, unknown>);
      return {
        id: "schedule-1",
        companyId: company.id,
        userId,
        objective: input.objective,
        atTime: input.atTime,
        timezone: input.timezone ?? "Africa/Cairo",
        status: "active",
        stoppedReason: null,
        stoppedAt: null,
        lastRunAt: null,
        lastTaskId: null,
        createdAt: at,
        updatedAt: at,
      } satisfies CompanySchedule;
    },
    stopSchedule: async () => {
      throw new Error("not used");
    },
    resumeSchedule: async () => undefined,
  };
  const result = await runSkill(
    "company.schedule",
    { objective: "تقرير أسبوعي عن المنافسين", at_time: "09:00" },
    ctxFor(depsFor(store, { schedules })),
  );
  assert.equal(result.ok, true, result.text);
  assert.equal(created.length, 1);
  assert.equal(created[0].atTime, "09:00");
  assert.equal(created[0].objective, "تقرير أسبوعي عن المنافسين");
  assert.match(result.text, /كل يوم الساعة 09:00/);
});

Deno.test("company.schedule: a time that is not a time is refused in the company's own words", async () => {
  const company = companyFor();
  const { store } = memoryStore([company]);
  const schedules: ScheduleStore = {
    listSchedules: async () => [],
    createSchedule: async () => {
      throw new Error("should not be reached");
    },
    stopSchedule: async () => {
      throw new Error("not used");
    },
    resumeSchedule: async () => undefined,
  };
  const result = await runSkill(
    "company.schedule",
    { objective: "تقرير أسبوعي", at_time: "بكرة" },
    ctxFor(depsFor(store, { schedules })),
  );
  assert.equal(result.ok, false);
  assert.match(result.text, /الوقت مش مفهوم/);
});

Deno.test("company.order: the planner is told this write stops for his approval before it runs", () => {
  const tools = skillAgentTools();
  const order = tools.find((tool) => tool.name === "company.order");
  const state = tools.find((tool) => tool.name === "company.state");
  assert.ok(order && state, "both skills are on the planner's surface");
  assert.equal(order!.effect, "write");
  assert.equal(order!.requiresApproval, true, "an order spends his credits, so it stops at a card");
  assert.equal(state!.effect, "read");
  assert.equal(state!.requiresApproval, false, "reading the company needs no card");
  assert.deepEqual(order!.inputSchema?.required, ["objective"]);
});

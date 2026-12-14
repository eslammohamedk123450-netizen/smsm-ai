/**
 * The virtual company, as the assistant's own tools.
 *
 * The page at /company/ talks to the `company` function; the bot must not grow a
 * second company beside it. So every tool here builds the same body the page
 * builds and hands it to the same handler (`handleCompanyRequest`), with the same
 * stores, the same queue and the same day book. What the bot adds is the words:
 * an order is his sentence, a day is reported in the day book's own status
 * words, and a refusal is the company's own sentence rather than a new one.
 *
 * Two rules, and they are the reason this module is the only door:
 *
 *   1. Nothing here invents an order, a department or a price. The objective is
 *      what the person said; the routing, the manager's question and the cap are
 *      the company's own decisions, taken by the handler.
 *   2. Every tool that writes is declared `write`, so the agent loop stops at a
 *      card showing the exact body before anything is sent, and the confirmed
 *      turn must carry the same body or it does not run. Sending an order starts
 *      work that spends his credits, so it is a write even though no card is
 *      charged: the cap in `spend.ts` is what bounds it.
 *
 * The tool contracts are declared once, here, and the skills family reads them,
 * so the schema the planner sees cannot drift from the schema this module
 * validates against.
 */

import { dayInCairo } from "./daybook.ts";
import type { DayBook } from "./daybook.ts";
import { readDaybook, writeDaybookOrder } from "./daybook_store.ts";
import { handleCompanyRequest } from "./handler.ts";
import type { CompanyQueue, CompanyStore, DaybookRead, DaybookWrite, ScheduleStore, SpentToday } from "./handler.ts";
import { hiredIn } from "./hiring.ts";
import { queueCompanyParts } from "./queue.ts";
import { createSchedule, listSchedules, resumeScheduleById, stopScheduleById } from "./schedules_store.ts";
import { spendState } from "./spend.ts";
import { spentToday } from "./spend_store.ts";
import { supabaseCompanyStore } from "./supabase_store.ts";
import type { Company, CompanyTaskResult } from "./types.ts";

/**
 * The stores one company request needs, resolved once.
 *
 * `client` is the service-role client the router already holds, so the company
 * reads and writes exactly what it reads and writes from its own page. A test
 * passes its own stores instead, and then the same tool bodies run against
 * memory: the action and the words are what is proven, not the database.
 */
export interface CompanyAssistantDeps {
  store: CompanyStore;
  queueParts?: CompanyQueue;
  writeDaybook?: DaybookWrite;
  readDaybook?: DaybookRead;
  spentToday?: SpentToday;
  schedules?: ScheduleStore;
  now?: () => string;
}

export function companyAssistantDeps(client: any, userId: string): CompanyAssistantDeps {
  return {
    store: supabaseCompanyStore(client, userId),
    // The parts go to the task queue, exactly as they do from the page, so an
    // order sent from the chat keeps running after the turn ends.
    queueParts: (queued) => queueCompanyParts(client, queued),
    writeDaybook: (entry) => writeDaybookOrder(client, entry),
    readDaybook: (entry) => readDaybook(client, entry),
    spentToday: ({ company, day }) => spentToday(client, { userId, companyId: company.id, day }),
    schedules: {
      listSchedules: (ownerId, companyId) => listSchedules(client, { userId: ownerId, companyId }),
      createSchedule: (entry) => createSchedule(client, entry),
      stopSchedule: (entry) => stopScheduleById(client, entry),
      resumeSchedule: (entry) => resumeScheduleById(client, entry),
    },
  };
}

const ORDER_WORDS: Record<string, string> = {
  working: "شغالة",
  done: "خلصت",
  held: "موقوفة",
  triage: "محتاجة توزيع",
  failed: "فشلت",
};

const DESK_WORDS: Record<string, string> = {
  queued: "في الطابور",
  running: "شغالة",
  done: "خلصت",
  held: "موقوفة",
  failed: "فشلت",
};

function clean(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

/** The department names for the keys a route chose, in the company's own words. */
function departmentNames(company: Company, keys: string[]): string[] {
  return keys
    .map((key) => company.departments.find((department) => department.key === key)?.name ?? "")
    .filter((name) => name.length > 0);
}

/** The company in one block: who works there, what today cost, and what today holds. */
export function companyStateText(input: {
  company: Company;
  companies: Company[];
  day: DayBook | null;
  spent: number;
  schedules: number;
}): string {
  const { company, day } = input;
  const staff = hiredIn(company).length;
  const state = spendState(company, input.spent);
  const lines: string[] = [
    `«${company.name}» — ${company.field}`,
    `الأقسام: ${company.departments.length} · الموظفين: ${staff} · المدير: ${company.manager.name}`,
    `صرف النهاردة: ${state.spent} من ${state.cap} كريدت${input.schedules ? ` · مواعيد شغالة: ${input.schedules}` : ""}`,
  ];
  if (input.companies.length > 1) {
    lines.push(`عندك ${input.companies.length} شركات، ودي اللي فتحتها آخر مرة.`);
  }
  const orders = Array.isArray(day?.orders) ? day!.orders! : [];
  if (orders.length === 0) {
    lines.push("مفيش أوامر النهاردة لسه.");
    return lines.join("\n");
  }
  const counts = day?.counts;
  lines.push(
    `النهاردة: ${Number(counts?.orders ?? orders.length)} أمر، ${Number(counts?.done ?? 0)} خلصوا، ${Number(counts?.held ?? 0)} موقوفين.`,
  );
  for (const order of orders.slice(0, 5)) {
    const status = ORDER_WORDS[String(order.status ?? "")] ?? "شغالة";
    lines.push(`${order.time ? `${order.time} — ` : ""}${clean(order.objective)}: ${status}`);
    if (order.openQuestion) lines.push(`   المدير بيسأل: ${clean(order.openQuestion)}`);
    for (const desk of Array.isArray(order.desks) ? order.desks : []) {
      const word = DESK_WORDS[String(desk.status ?? "")] ?? "شغالة";
      const note = desk.status === "held" && desk.reviewNote ? ` (${clean(desk.reviewNote)})` : "";
      const did = desk.status === "done" && desk.did ? `: ${clean(desk.did).slice(0, 200)}` : "";
      lines.push(`   — ${clean(desk.departmentName) || "مكتب"}: ${word}${did}${note}`);
    }
  }
  return lines.join("\n");
}

/** What he reads the moment an order is accepted. Never that it is done. */
export function orderAcceptedText(company: Company, task: CompanyTaskResult): string {
  const names = departmentNames(company, task.route?.departmentKeys ?? []);
  const who = names.length ? names.join("، ") : "";
  const head = who
    ? `الشركة بدأت في الأمر ده على: ${who}.`
    : `المدير أخد الأمر وبيوزّعه بنفسه.`;
  const caveat = task.caveat ? `\n${clean(task.caveat)}` : "";
  return `${head}\nكل مكتب عمل إيه هتلاقيه في كتاب اليوم على صفحة الشركة.${caveat}`;
}

/** An order the manager is still asking about: his question is the answer, not ours. */
export function waitingText(task: CompanyTaskResult): string {
  const asked = clean(task.answer);
  const caveat = clean(task.caveat);
  return [asked, caveat].filter((line) => line.length > 0).join("\n");
}

export type CompanyAssistantToolName =
  | "company.state"
  | "company.create"
  | "company.order"
  | "company.answer"
  | "company.hire"
  | "company.schedule";

export interface CompanyAssistantTool {
  name: CompanyAssistantToolName;
  description: string;
  effect: "read" | "write";
  requiresApproval: boolean;
  inputSchema: Record<string, unknown>;
}

/**
 * The tools, declared once. `effect: "write"` is what makes the loop stop at a
 * card: it is set on everything that changes the company or spends his credits,
 * and on nothing else.
 */
export const companyAssistantTools: CompanyAssistantTool[] = [
  {
    name: "company.state",
    description:
      "اقرأ حالة الشركة: اسمها ومجالها، الأقسام والموظفين، الأوامر اللي النهاردة وحالة كل مكتب، والصرف النهاردة مقابل السقف، والمواعيد الشغالة.",
    effect: "read",
    requiresApproval: false,
    inputSchema: {
      type: "object",
      properties: {
        company: { type: "string", minLength: 1, maxLength: 120, description: "اسم الشركة لو عنده أكتر من واحدة." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "company.create",
    description:
      "أنشئ شركة افتراضية للمستخدم: اسم الشركة والمجال اللي بتشتغل فيه، والأقسام والمدير بيتولّدوا من المجال.",
    effect: "write",
    requiresApproval: true,
    inputSchema: {
      type: "object",
      required: ["name"],
      properties: {
        name: { type: "string", minLength: 2, maxLength: 60, description: "اسم الشركة بكلامه." },
        field: { type: "string", minLength: 2, maxLength: 80, description: "المجال: بتبيع إيه أو بتقدم إيه." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "company.order",
    description:
      "ابعت أمر للشركة: الهدف بكلام المستخدم زي ما قاله، والشركة هي اللي توزّعه على الأقسام وتشغّله. الأمر بيصرف من رصيده، فبيتقف على كارت موافقة الأول.",
    effect: "write",
    requiresApproval: true,
    inputSchema: {
      type: "object",
      required: ["objective"],
      properties: {
        objective: {
          type: "string",
          minLength: 3,
          maxLength: 2000,
          description: "الأمر نفسه بكلام المستخدم، من غير إعادة صياغة.",
        },
        company: { type: "string", minLength: 1, maxLength: 120, description: "اسم الشركة لو عنده أكتر من واحدة." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "company.answer",
    description:
      "ردّ على سؤال المدير في أمر واقف: التفصيلة أو السعر اللي طلبه بكلام المستخدم. الرد ممكن يخلّي الأمر يبدأ، فبيتقف على كارت موافقة الأول.",
    effect: "write",
    requiresApproval: true,
    inputSchema: {
      type: "object",
      required: ["text"],
      properties: {
        text: { type: "string", minLength: 1, maxLength: 1000, description: "ردّه للمدير بكلامه هو." },
        order: {
          type: "string",
          minLength: 1,
          maxLength: 300,
          description: "الأمر اللي بيرد عليه: نص من الأمر أو رقمه. لو سايب، بياخد آخر أمر مستني.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "company.hire",
    description:
      "وظّف حد في قسم: اسم القسم والاسم اللي عايزه (اختياري). القسم لو مش موجود بيتضاف، والموظف بيتحفظ في الشركة.",
    effect: "write",
    requiresApproval: true,
    inputSchema: {
      type: "object",
      required: ["department"],
      properties: {
        department: { type: "string", minLength: 2, maxLength: 60, description: "اسم القسم زي ما قاله، أو قسم موجود." },
        name: { type: "string", minLength: 2, maxLength: 40, description: "اسم الموظف لو سمّاه." },
        role: { type: "string", minLength: 2, maxLength: 60, description: "وظيفته في القسم لو قالها." },
        company: { type: "string", minLength: 1, maxLength: 120, description: "اسم الشركة لو عنده أكتر من واحدة." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "company.schedule",
    description:
      "حدّد ميعاد يومي: الشركة تبعت أمر معيّن لوحدها كل يوم في نفس الساعة. الأمر بيصرف كل مرة، فبيتقف على كارت موافقة الأول.",
    effect: "write",
    requiresApproval: true,
    inputSchema: {
      type: "object",
      required: ["objective", "at_time"],
      properties: {
        objective: { type: "string", minLength: 3, maxLength: 2000, description: "الأمر اللي يتبعت كل يوم بكلامه." },
        at_time: { type: "string", minLength: 4, maxLength: 8, description: "الساعة بصيغة HH:MM بنظام ٢٤ ساعة." },
        company: { type: "string", minLength: 1, maxLength: 120, description: "اسم الشركة لو عنده أكتر من واحدة." },
      },
      additionalProperties: false,
    },
  },
];

export interface CompanyAssistantResult {
  ok: boolean;
  text: string;
  data?: unknown;
  refused?: string;
}

function refused(text: string, code: string): CompanyAssistantResult {
  return { ok: false, text, refused: code };
}

/** The company a request names, or the one he touched last. Never a company he does not own. */
async function resolveCompany(
  deps: CompanyAssistantDeps,
  userId: string,
  reference: unknown,
): Promise<{ company: Company | null; companies: Company[] }> {
  const companies = await deps.store.listCompanies(userId);
  const wanted = clean(reference).toLowerCase();
  if (wanted) {
    const exact = companies.find((company) => company.name.toLowerCase() === wanted);
    if (exact) return { company: exact, companies };
    const partial = companies.filter((company) => company.name.toLowerCase().includes(wanted));
    if (partial.length === 1) return { company: partial[0], companies };
  }
  const last = await deps.store.loadCompany(userId);
  return { company: last, companies };
}

function failureOf(body: Record<string, unknown>, status: number): CompanyAssistantResult {
  const said = clean(body.error);
  if (status === 402) return refused(said || "سقف الصرف النهاردة خلص، فمفيش أمر جديد هيتبعت.", "spend_cap");
  if (status === 409) return refused(said || "مفيش شركة على حسابه لسه.", "no_company");
  if (status === 503) return refused(said || "المواعيد مش متاحة دلوقتي.", "schedules_unavailable");
  if (status === 404) return refused(said || "الحاجة اللي بيدور عليها مش موجودة في الشركة دي.", "not_found");
  if (status === 400) return refused(said || "الطلب ناقص حاجة، والشركة مردّتهوش.", "bad_request");
  return refused(said || "مقدرتش أوصل للشركة دلوقتي، فمفيش حاجة اتعملت.", "company_unavailable");
}

/** The waiting orders, newest first: the only orders a reply can move. */
function waitingOrders(tasks: CompanyTaskResult[]): CompanyTaskResult[] {
  return tasks.filter((task) => {
    if ((task.work ?? []).length > 0) return false;
    if (task.status !== "triage" && task.status !== "held") return false;
    return task.thread ? task.thread.awaiting : true;
  });
}

/**
 * One tool, one company request. The handler is the only writer, so the bot and
 * the page cannot disagree about what an order did.
 */
export async function executeCompanyAssistantTool(input: {
  tool: CompanyAssistantToolName;
  input: Record<string, unknown>;
  userId: string;
  deps: CompanyAssistantDeps;
}): Promise<CompanyAssistantResult> {
  const { tool, userId, deps } = input;
  const body = input.input ?? {};
  const now = deps.now ?? (() => new Date().toISOString());

  if (tool === "company.state") {
    const { company, companies } = await resolveCompany(deps, userId, body.company);
    if (!company) {
      return refused(
        "مفيش شركة على حسابه لسه. لو عايز، أقدر أعملها من هنا: قوللي اسمها ومجالها.",
        "no_company",
      );
    }
    const spent = deps.spentToday
      ? await deps.spentToday({ userId, company, day: dayInCairo(now()) })
      : 0;
    const day = deps.readDaybook ? await deps.readDaybook({ company, userId }) : null;
    const schedules = deps.schedules ? await deps.schedules.listSchedules(userId, company.id) : [];
    return {
      ok: true,
      text: companyStateText({
        company,
        companies,
        day,
        spent,
        schedules: schedules.filter((schedule) => schedule.status === "active").length,
      }),
      data: { company, companies, day, spent, schedules },
    };
  }

  if (tool === "company.create") {
    const name = clean(body.name);
    const field = clean(body.field);
    if (!name) return refused("محتاج اسم الشركة الأول.", "name_required");
    const result = await handleCompanyRequest({
      body: { action: "create", name, field },
      userId,
      store: deps.store,
      runDepartment: async () => ({ content: "", calls: 0, error: "no_inline_department" }),
      queueParts: deps.queueParts,
      writeDaybook: deps.writeDaybook,
      readDaybook: deps.readDaybook,
      spentToday: deps.spentToday,
      schedules: deps.schedules,
      now: deps.now,
    });
    if (result.status !== 200) return failureOf(result.body, result.status);
    const company = result.body.company as Company;
    return {
      ok: true,
      text: `عملت شركة «${company.name}» في ${company.field}. فيها ${company.departments.length} أقسام، والمدير ${company.manager.name}.\nهتلاقيها على صفحة الشركة، وابعتلي أول أمر وأنا أوصّله.`,
      data: { company },
    };
  }

  if (tool === "company.order") {
    const objective = clean(body.objective);
    if (!objective) return refused("محتاج الأمر نفسه: عايز الشركة تعمل إيه؟", "objective_required");
    const { company } = await resolveCompany(deps, userId, body.company);
    if (!company) {
      return refused("مفيش شركة على حسابه لسه، فمفيش أمر يتبعت. أعملها الأول من صفحة الشركة أو من هنا.", "no_company");
    }
    const result = await handleCompanyRequest({
      body: { action: "task", objective, companyId: company.id },
      userId,
      store: deps.store,
      runDepartment: async () => ({ content: "", calls: 0, error: "no_inline_department" }),
      queueParts: deps.queueParts,
      writeDaybook: deps.writeDaybook,
      readDaybook: deps.readDaybook,
      spentToday: deps.spentToday,
      schedules: deps.schedules,
      now: deps.now,
    });
    if (result.status !== 200 && result.status !== 202) return failureOf(result.body, result.status);
    const task = result.body.task as CompanyTaskResult;
    if (!task) return refused("الشركة مردّتش على الأمر، فمش هقول إنه اتبعت.", "no_task");
    const waiting = task.status === "triage" || task.status === "held";
    return {
      ok: true,
      text: waiting ? waitingText(task) : orderAcceptedText(company, task),
      data: { task },
    };
  }

  if (tool === "company.answer") {
    const said = clean(body.text);
    if (!said) return refused("محتاج ردّه للمدير الأول.", "text_required");
    const { company } = await resolveCompany(deps, userId, body.company);
    if (!company) return refused("مفيش شركة على حسابه لسه.", "no_company");
    const tasks = await deps.store.listTasks(userId, company.id, 50);
    const waiting = waitingOrders(tasks);
    if (waiting.length === 0) {
      return refused("مفيش أمر مستني ردّه دلوقتي، فمفيش حد يرد عليه.", "no_waiting_order");
    }
    const reference = clean(body.order).toLowerCase();
    let target = waiting[0];
    if (reference) {
      const byId = waiting.find((task) => task.id === reference);
      const byText = waiting.filter((task) => clean(task.objective).toLowerCase().includes(reference));
      if (byId) target = byId;
      else if (byText.length === 1) target = byText[0];
      else if (byText.length > 1) {
        return refused(
          `فيه أكتر من أمر مستني وفيهم الكلام ده: ${byText.map((task) => clean(task.objective)).join(" · ")}. قوللي أنهي واحد.`,
          "ambiguous_order",
        );
      }
    }
    const result = await handleCompanyRequest({
      body: { action: "talk", orderId: target.id, text: said, companyId: company.id },
      userId,
      store: deps.store,
      runDepartment: async () => ({ content: "", calls: 0, error: "no_inline_department" }),
      queueParts: deps.queueParts,
      writeDaybook: deps.writeDaybook,
      readDaybook: deps.readDaybook,
      spentToday: deps.spentToday,
      schedules: deps.schedules,
      now: deps.now,
    });
    if (result.status !== 200 && result.status !== 202) return failureOf(result.body, result.status);
    const task = result.body.task as CompanyTaskResult;
    if (!task) return refused("الرد ماوصلش للشركة، فمش هقول إنه اتسجّل.", "no_task");
    const stillWaiting = task.status === "triage" || task.status === "held";
    return {
      ok: true,
      text: stillWaiting ? waitingText(task) : `وصل ردّه للمدير على أمر «${clean(task.objective)}».\n${orderAcceptedText(company, task)}`,
      data: { task },
    };
  }

  if (tool === "company.hire") {
    const department = clean(body.department);
    if (!department) return refused("محتاج اسم القسم اللي هيشتغل فيه.", "department_required");
    const { company } = await resolveCompany(deps, userId, body.company);
    if (!company) return refused("مفيش شركة على حسابه لسه، فمفيش قسم يوظّف فيه.", "no_company");
    const suggested = await handleCompanyRequest({
      body: { action: "hiring.suggest", departmentName: department, count: 1, companyId: company.id },
      userId,
      store: deps.store,
      runDepartment: async () => ({ content: "", calls: 0, error: "no_inline_department" }),
      queueParts: deps.queueParts,
      writeDaybook: deps.writeDaybook,
      readDaybook: deps.readDaybook,
      spentToday: deps.spentToday,
      schedules: deps.schedules,
      now: deps.now,
    });
    if (suggested.status !== 200) return failureOf(suggested.body, suggested.status);
    const suggestions = (suggested.body.suggestions ?? []) as Array<Record<string, unknown>>;
    const offered = suggestions[0];
    if (!offered) return refused("مقدرتش أطلع حد مناسب للقسم ده دلوقتي.", "no_suggestion");
    const hired = await handleCompanyRequest({
      body: {
        action: "hiring.hire",
        companyId: company.id,
        employee: {
          id: offered.id,
          name: clean(body.name) || clean(offered.name),
          role: clean(body.role) || clean(offered.role),
          departmentKey: offered.departmentKey,
          skills: offered.skills,
        },
      },
      userId,
      store: deps.store,
      runDepartment: async () => ({ content: "", calls: 0, error: "no_inline_department" }),
      queueParts: deps.queueParts,
      writeDaybook: deps.writeDaybook,
      readDaybook: deps.readDaybook,
      spentToday: deps.spentToday,
      schedules: deps.schedules,
      now: deps.now,
    });
    if (hired.status !== 200) return failureOf(hired.body, hired.status);
    const saved = hired.body.company as Company;
    const person = hiredIn(saved).find((employee) => employee.departmentKey === offered.departmentKey
      && employee.name === (clean(body.name) || clean(offered.name)));
    const departmentName = saved.departments.find((item) => item.key === offered.departmentKey)?.name ?? department;
    const name = person?.name ?? (clean(body.name) || clean(offered.name));
    const role = person?.role ?? (clean(body.role) || clean(offered.role));
    return {
      ok: true,
      text: `وظّفت ${name} — ${role} في ${departmentName}. بقى في الشركة وهتلاقيه في صفحة الشركة.`,
      data: { company: saved, employee: person ?? null },
    };
  }

  if (tool === "company.schedule") {
    const objective = clean(body.objective);
    const at = clean(body.at_time);
    if (!objective) return refused("محتاج الأمر اللي الشركة تبعته كل يوم.", "objective_required");
    if (!at) return refused("محتاج الساعة اللي يتبعت فيها الأمر كل يوم.", "time_required");
    const { company } = await resolveCompany(deps, userId, body.company);
    if (!company) return refused("مفيش شركة على حسابه لسه، فمفيش ميعاد يتحدد.", "no_company");
    const result = await handleCompanyRequest({
      body: { action: "schedule.create", objective, atTime: at, companyId: company.id },
      userId,
      store: deps.store,
      runDepartment: async () => ({ content: "", calls: 0, error: "no_inline_department" }),
      queueParts: deps.queueParts,
      writeDaybook: deps.writeDaybook,
      readDaybook: deps.readDaybook,
      spentToday: deps.spentToday,
      schedules: deps.schedules,
      now: deps.now,
    });
    if (result.status !== 200) return failureOf(result.body, result.status);
    const schedule = result.body.schedule as { atTime?: string; objective?: string };
    return {
      ok: true,
      text: `حددت ميعاد: الشركة هتبعت «${clean(schedule.objective ?? objective)}» كل يوم الساعة ${clean(schedule.atTime ?? at)}.\nكل مرة بتصرف من رصيده زي أي أمر، والسقف اليومي هو اللي بيوقفها.`,
      data: { schedule },
    };
  }

  return refused("الطلب ده مش من أدوات الشركة.", "unknown_tool");
}

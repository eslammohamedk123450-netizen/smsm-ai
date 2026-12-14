/**
 * The company request handler, separated from the HTTP glue so it can be run
 * against a memory store in a test.
 *
 * Four actions and no more: create a company, list the person's companies, read
 * one company's state, and send it a task. The handler owns no prompt and no
 * model call. A department's work arrives through `runDepartment`, which in
 * production is one ordinary agent request with the department's brief, so the
 * company spends the user's credits the same way any other turn does and adds no
 * second billing path.
 *
 * Every action is about one company, chosen by id, because a person has more
 * than one. A request that names no company gets the one he touched last, which
 * is what the page shows when it opens; a request that names a company he does
 * not own finds nothing, because the store reads by owner and id together.
 */

import { createMemoryBoard } from "../agent_team/board.ts";
import { joinTeamResults } from "../agent_team/team_run.ts";
import type { MemberRunInput } from "../agent_team/team_run.ts";
import type { MemberOutcome } from "../agent_team/types.ts";
import { queuedTask } from "./dispatch.ts";
import type { DayBook } from "./daybook.ts";
import { dayInCairo } from "./daybook.ts";
import { addDepartment, buildCompany, CompanyInputError } from "./roster.ts";
import { normalizeText } from "./text.ts";
import { routeCompanyTask } from "./routing.ts";
import { agreedPriceLine, asksForPrice, priceQuestion, statedPrice, subjectOf } from "./price.ts";
import { runCompanyTask } from "./run.ts";
import { orderCost, spendRefusal, spendState } from "./spend.ts";
import { normalizedTime } from "./schedules.ts";
import { addEmployeeSkill, hireEmployee, suggestEmployees } from "./hiring.ts";
import type { Employee } from "./hiring.ts";
import type { CompanySchedule } from "./schedules.ts";
import type { SpendState } from "./spend.ts";
import type { Company, CompanyTaskResult } from "./types.ts";

import { freshTaskId, normalizeIdempotencyKey, taskIdForKey } from "./idempotency.ts";

export type CompanyStore = {
  /** Every company this person owns, newest first: the switcher. */
  listCompanies(userId: string): Promise<Company[]>;
  /**
   * One company by id, or the one he touched last when no id is given. The read
   * is scoped by owner as well as id, so an id that is not his finds nothing.
   */
  loadCompany(userId: string, companyId?: string): Promise<Company | null>;
  /** Writes the company and returns it carrying the row's own id. */
  saveCompany(userId: string, company: Company): Promise<Company>;
  listTasks(userId: string, companyId: string, limit: number): Promise<CompanyTaskResult[]>;
  saveTask(userId: string, task: CompanyTaskResult): Promise<void>;
};

export type DepartmentRunner = (input: {
  company: Company;
  departmentKey: string;
  brief: string;
}) => Promise<{ content: string; calls: number; error?: string }>;

/** Hands the departments' parts to the task queue, so the work survives the page. */
export type CompanyQueue = (input: { userId: string; company: Company; task: CompanyTaskResult }) => Promise<number>;

/** Writes and reads the day book. In production these are the Supabase tables. */
export type DaybookWrite = (input: { company: Company; task: CompanyTaskResult; userId: string; at: string }) => Promise<void>;
export type DaybookRead = (input: { company: Company; userId: string; day?: string }) => Promise<DayBook>;

/** The company's clock: what it has scheduled, and the stop that says why. */
export type ScheduleStore = {
  listSchedules(userId: string, companyId: string): Promise<CompanySchedule[]>;
  createSchedule(input: {
    userId: string;
    companyId: string;
    objective: string;
    atTime: string;
    timezone?: string;
  }): Promise<CompanySchedule>;
  stopSchedule(input: { userId: string; schedule: CompanySchedule; reason: unknown; at: string }): Promise<CompanySchedule>;
  resumeSchedule(input: { userId: string; id: string; at: string }): Promise<void>;
};

/**
 * What this company has spent on his day, in credits. The cap is measured
 * against it, so it is the store that answers, not a constant.
 */
export type SpentToday = (input: { userId: string; company: Company; day: string }) => Promise<number>;

export type CompanyResponse = { status: number; body: Record<string, unknown> };

function fail(status: number, message: string): CompanyResponse {
  return { status, body: { error: message } };
}

function companyIdFrom(body: Record<string, unknown>): string {
  return typeof body.companyId === "string" ? body.companyId.trim() : "";
}

/** How long a department may take inside a request before it is called off. */
const INLINE_RUN_TIMEOUT_MS = 90_000;

async function withTimeout<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((resolve) => { timer = setTimeout(() => resolve(fallback), ms); });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function handleCompanyRequest(input: {
  body: Record<string, unknown>;
  userId: string;
  store: CompanyStore;
  runDepartment: DepartmentRunner;
  /**
   * Set in production: the parts go to the task queue and the settle pass closes
   * the task. Unset in the preview and in tests, where the departments run
   * inside this request.
   */
  queueParts?: CompanyQueue;
  /** Set in production and in the preview; absent where there is nothing to record. */
  writeDaybook?: DaybookWrite;
  readDaybook?: DaybookRead;
  /** Set in production. Absent means nothing has been spent, which is true of a fresh day. */
  spentToday?: SpentToday;
  /** Set in production and in the preview: the company's schedules. */
  schedules?: ScheduleStore;
  now?: () => string;
}): Promise<CompanyResponse> {
  const { body, userId, store, runDepartment } = input;
  const action = typeof body.action === "string" ? body.action : "";
  const requestedCompanyId = companyIdFrom(body);
  const clock = input.now ?? (() => new Date().toISOString());

  if (action === "create") {
    try {
      const built = buildCompany({ name: body.name, field: body.field, now: clock() });
      // The store assigns the row's uuid, so the company returned to the page is
      // the one that will be read back by id.
      const company = await store.saveCompany(userId, built);
      return { status: 200, body: { company } };
    } catch (error) {
      if (error instanceof CompanyInputError) return fail(400, error.message);
      throw error;
    }
  }

  if (action === "companies") {
    const companies = await store.listCompanies(userId);
    return { status: 200, body: { companies } };
  }

  if (action === "state") {
    const companies = await store.listCompanies(userId);
    const company = await store.loadCompany(userId, requestedCompanyId || undefined);
    if (!company) return { status: 200, body: { company: null, companies, tasks: [], day: null } };
    const tasks = await store.listTasks(userId, company.id, 20);
    const day = input.readDaybook
      ? await input.readDaybook({ company, userId, day: typeof body.day === "string" ? body.day : undefined })
      : null;
    const schedules = input.schedules ? await input.schedules.listSchedules(userId, company.id) : [];
    return { status: 200, body: { company, companies, tasks, day, schedules } };
  }

  if (action === "task") {
    const company = await store.loadCompany(userId, requestedCompanyId || undefined);
    if (!company) return fail(409, "اعمل الشركة الأول، وبعدها ابعت المهمة.");

    const objective = typeof body.objective === "string" ? body.objective.trim() : "";
    let route;
    try {
      route = routeCompanyTask(company, objective);
    } catch (error) {
      if (error instanceof CompanyInputError) return fail(400, error.message);
      throw error;
    }

    // The cap is checked before anything is saved or queued: an order the day
    // cannot pay for returns the refusal and leaves nothing behind, which is the
    // only version of this that stops a company rather than describing it. A
    // task nobody owns costs nothing, so triage is never refused.
    const day = dayInCairo(clock());
    const spent = input.spentToday ? await input.spentToday({ userId, company, day }) : 0;
    const state: SpendState = spendState(company, spent);
    const refusal = spendRefusal(state, route.triage ? 0 : orderCost(route.departmentKeys.length));
    if (refusal) return { status: 402, body: { error: refusal, spend: state } };

    // One price, settled before any desk starts. His 14 Dec campaign asked for a final price after a
    // discount; each desk priced the shirt on its own, they disagreed (270 against 450), and the
    // reviewer refused the order - correctly, because two numbers for one shirt is a real
    // contradiction. A price the brief states is used as it is. A price the company already settled
    // is reused and named. Otherwise the manager asks him, in one line, and no desk starts: a number
    // the manager invents is exactly what the reviewer exists to catch.
    let price: number | null = null;
    if (asksForPrice(objective)) {
      price = statedPrice(objective);
      if (price === null) {
        const recent = await store.listTasks(userId, company.id, 10);
        const seen = new Set<number>();
        for (const task of recent) {
          for (const part of task.work ?? []) {
            for (const match of String(part.content ?? "").matchAll(/(\d{2,6})\s*(?:جنيه|ج\.م|جم|egp|le)/giu)) {
              const value = Number(match[1]);
              if (Number.isFinite(value) && value > 0) seen.add(value);
            }
          }
        }
        if (seen.size === 1) price = [...seen][0];
      }
      if (price === null) {
        const at = clock();
        const key = normalizeIdempotencyKey(body.idempotencyKey);
        const taskId = key ? await taskIdForKey(key) : freshTaskId();
        const known = (await store.listTasks(userId, company.id, 50)).find((candidate) => candidate.id === taskId);
        if (known) return { status: 200, body: { task: known } };
        const question = priceQuestion(company.manager.name, subjectOf(objective));
        const draft = queuedTask({
          company,
          taskId,
          objective,
          // No desks on the order: the manager has not decided who works until the price is settled,
          // and a queued desk row would say work started when nothing did.
          route: { ...route, departmentKeys: [], reason: question },
          at,
        });
        const held = {
          ...draft,
          status: "held" as const,
          answer: `${question}\nمفيش قسم بدأ لحد ما تبعت السعر.`,
        };
        await store.saveTask(userId, held);
        if (input.writeDaybook) await input.writeDaybook({ company, task: held, userId, at });
        return { status: 202, body: { task: held } };
      }
    }
    // The settled number is handed to every desk as a fact in the objective they are given.
    const deskObjective = price === null ? objective : `${objective}\n${agreedPriceLine(price)}`;

    if (input.queueParts && !route.triage) {
      const at = clock();
      // A sender that can retry - a schedule, a slow page, a dropped
      // connection - sends an idempotency key, and the task id is derived from
      // it, so the retry lands on the same order instead of a second one.
      const key = normalizeIdempotencyKey(body.idempotencyKey);
      const taskId = key ? await taskIdForKey(key) : freshTaskId();
      // A replay is the order as it stands, not a second write of it. Saving the
      // rebuilt task would move its stages to the retry's clock, and the day book
      // reads those stages for the desk's own timing.
      const known = (await store.listTasks(userId, company.id, 50)).find((candidate) => candidate.id === taskId);
      if (known) return { status: 200, body: { task: known } };
      const queued = queuedTask({
        company,
        taskId,
        objective: deskObjective,
        route,
        at,
      });
      await store.saveTask(userId, queued);
      // The day book is written before the parts are queued: the order happened
      // either way, and a record that only exists when the queue accepts it
      // would hide exactly the case he needs to see.
      if (input.writeDaybook) {
        await input.writeDaybook({ company, task: queued, userId, at });
      }
      await input.queueParts({ userId, company, task: queued });
      return { status: 202, body: { task: queued } };
    }

    // The same key, the same order - in this path too. A preview and a queue
    // that disagree about a retry would disagree about the day book as well.
    const inlineKey = normalizeIdempotencyKey(body.idempotencyKey);
    const inlineId = inlineKey ? await taskIdForKey(inlineKey) : "";
    if (inlineId) {
      const known = (await store.listTasks(userId, company.id, 50)).find((candidate) => candidate.id === inlineId);
      if (known) return { status: 200, body: { task: known } };
    }

    // Recorded before the model is asked anything. A triaged order exists the
    // moment it arrives, so the office shows the manager holding it and a failed
    // run leaves a visible order with a reason instead of a hole. The queued path
    // always did this; the inline path wrote only after everything came back.
    const draft = queuedTask({
      company,
      taskId: inlineId || freshTaskId(),
      objective: deskObjective,
      route,
      at: clock(),
    });
    const opened = route.triage ? { ...draft, status: "triage" as const } : draft;
    await store.saveTask(userId, opened);
    if (input.writeDaybook) {
      await input.writeDaybook({ company, task: opened, userId, at: clock() });
    }

    let finished: CompanyTaskResult;
    try {
      finished = await runCompanyTask({
      company,
      objective,
      userId,
      deps: {
        board: createMemoryBoard(),
        runMember: async (memberInput: MemberRunInput): Promise<MemberOutcome> => {
          const departmentKey = memberInput.member.id.replace(/^dept:/, "");
          const result = await withTimeout(
            runDepartment({ company, departmentKey, brief: memberInput.slot.brief }),
            INLINE_RUN_TIMEOUT_MS,
            { content: "", calls: 0, error: "القسم مردّش في الوقت المسموح." },
          );
          return {
            memberId: memberInput.member.id,
            memberName: memberInput.member.name,
            slotKey: memberInput.slot.slotKey,
            status: result.error ? "failed" : "completed",
            content: result.content,
            calls: result.calls,
            artifactKey: `part:${memberInput.slot.slotKey}`,
            ...(result.error ? { error: result.error } : {}),
          };
        },
        join: joinTeamResults,
        now: input.now,
      },
      });
    } catch (error) {
      // The order exists already, so a division that falls over leaves a visible
      // order that says it stopped - not a blank row and not a missing one.
      const said = (error as Error)?.message?.slice(0, 200) || "القسم وقف من غير سبب مكتوب.";
      finished = {
        ...opened,
        status: "failed",
        answer: `وقفت: ${said}`,
        stages: [...opened.stages, { kind: "closed", label: "وقف قبل ما يسلّم", at: clock() }],
      };
    }

    const task = { ...finished, id: opened.id };
    await store.saveTask(userId, task);
    if (input.writeDaybook) {
      await input.writeDaybook({ company, task, userId, at: clock() });
    }
    return { status: 200, body: { task } };
  }

  if (action === "hiring.suggest") {
    const company = await store.loadCompany(userId, requestedCompanyId || undefined);
    if (!company) return fail(409, "اعمل الشركة الأول، وبعدها وظّف.");
    try {
      // The desk is either one he picked from the roster or one he typed by
      // name. A name the company does not have yet is a department he is asking
      // for, so it joins the company before anybody is suggested for it: the
      // org he sees on the page and the desk the people go into are the same
      // thing, and a department is not a list entry the page keeps for itself.
      const typed = typeof body.departmentName === "string" ? body.departmentName.trim() : "";
      const picked = typeof body.departmentKey === "string" ? body.departmentKey.trim() : "";
      let target = company;
      let departmentKey = picked;
      if (!departmentKey && typed) {
        const existing = company.departments.find(
          (department) => department.key === typed || normalizeText(department.name) === normalizeText(typed),
        );
        if (existing) {
          departmentKey = existing.key;
        } else {
          target = addDepartment(company, { name: typed });
          departmentKey = target.departments[target.departments.length - 1].key;
        }
      }
      const suggestions = suggestEmployees(target, {
        departmentKey,
        count: typeof body.count === "number" ? body.count : 1,
        at: clock(),
      });
      const saved = target === company ? company : await store.saveCompany(userId, target);
      return { status: 200, body: { suggestions, company: saved } };
    } catch (error) {
      if (error instanceof CompanyInputError) return fail(400, error.message);
      throw error;
    }
  }

  if (action === "hiring.hire") {
    const company = await store.loadCompany(userId, requestedCompanyId || undefined);
    if (!company) return fail(409, "اعمل الشركة الأول، وبعدها وظّف.");
    try {
      const employee = body.employee as Partial<Employee> | undefined;
      const hired = hireEmployee(company, { employee: employee ?? {}, at: clock() });
      // The hire is saved on the company row it belongs to, so it can never be
      // read or reached from another company.
      const saved = await store.saveCompany(userId, hired);
      return { status: 200, body: { company: saved } };
    } catch (error) {
      if (error instanceof CompanyInputError) return fail(400, error.message);
      throw error;
    }
  }

  if (action === "hiring.skill") {
    const company = await store.loadCompany(userId, requestedCompanyId || undefined);
    if (!company) return fail(409, "اعمل الشركة الأول، وبعدها وظّف.");
    try {
      const updated = addEmployeeSkill(company, {
        employeeId: String(body.employeeId ?? ""),
        skill: String(body.skill ?? ""),
      });
      const saved = await store.saveCompany(userId, updated);
      return { status: 200, body: { company: saved } };
    } catch (error) {
      if (error instanceof CompanyInputError) return fail(400, error.message);
      throw error;
    }
  }

  if (action === "schedule.create") {
    const company = await store.loadCompany(userId, requestedCompanyId || undefined);
    if (!company) return fail(409, "اعمل الشركة الأول، وبعدها حدد ميعاد.");
    if (!input.schedules) return fail(503, "التوقيت مش متاح دلوقتي.");
    const objective = typeof body.objective === "string" ? body.objective.trim() : "";
    try {
      const schedule = await input.schedules.createSchedule({
        userId,
        companyId: company.id,
        objective,
        // The time he typed is read the way he types it, and a time that is not
        // a time is refused in his words rather than stored as text.
        atTime: normalizedTime(String(body.atTime ?? "")),
      });
      return { status: 200, body: { schedule } };
    } catch (error) {
      if (error instanceof CompanyInputError) return fail(400, error.message);
      throw error;
    }
  }

  if (action === "schedule.stop") {
    const company = await store.loadCompany(userId, requestedCompanyId || undefined);
    if (!company || !input.schedules) return fail(409, "مفيش شركة أو مفيش توقيت.");
    const scheduleId = typeof body.scheduleId === "string" ? body.scheduleId.trim() : "";
    const list = await input.schedules.listSchedules(userId, company.id);
    const schedule = list.find((candidate) => candidate.id === scheduleId);
    if (!schedule) return fail(404, "الميعاد ده مش موجود في الشركة دي.");
    try {
      const stopped = await input.schedules.stopSchedule({
        userId,
        schedule,
        reason: body.reason,
        at: clock(),
      });
      return { status: 200, body: { schedule: stopped } };
    } catch (error) {
      if (error instanceof CompanyInputError) return fail(400, error.message);
      throw error;
    }
  }

  if (action === "schedule.resume") {
    const company = await store.loadCompany(userId, requestedCompanyId || undefined);
    if (!company || !input.schedules) return fail(409, "مفيش شركة أو مفيش توقيت.");
    const scheduleId = typeof body.scheduleId === "string" ? body.scheduleId.trim() : "";
    const list = await input.schedules.listSchedules(userId, company.id);
    if (!list.some((candidate) => candidate.id === scheduleId)) {
      return fail(404, "الميعاد ده مش موجود في الشركة دي.");
    }
    await input.schedules.resumeSchedule({ userId, id: scheduleId, at: clock() });
    return { status: 200, body: { resumed: scheduleId } };
  }

  return fail(400, "action غير معروف. المتاح: create, companies, state, task, hiring.suggest, hiring.hire, hiring.skill, schedule.create, schedule.stop, schedule.resume.");
}

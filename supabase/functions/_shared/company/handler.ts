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
import { managerAsking, managerOpening, managerReply, managerStillUnsure, notesOf, orderObjective, threadAnswer } from "./conversation.ts";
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

/**
 * An order that is still waiting on him: nothing has run, and the manager has a
 * question standing. Those are the only orders a second identical send can
 * duplicate, because an order that already ran is a different request.
 */
function isWaitingOnHim(task: CompanyTaskResult): boolean {
  if ((task.work ?? []).length > 0) return false;
  if (task.status !== "triage" && task.status !== "held") return false;
  return task.thread ? task.thread.awaiting : true;
}

/** The Cairo day an order was written on, from its first stage. */
function dayOf(task: CompanyTaskResult): string {
  const first = task.stages?.[0]?.at;
  return first ? dayInCairo(first) : "";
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

  /**
   * Put an order out to the departments it belongs to.
   *
   * One place, because an order can go out more than once: the first time, and
   * again after he has talked it over with the manager. The cap is checked here
   * rather than only on arrival, so a resumed order cannot walk past a cap the
   * day has already reached, and the revision counter is bumped here so every
   * path counts the same way.
   */
  async function dispatchOrder(company: Company, order: CompanyTaskResult): Promise<CompanyResponse> {
    const day = dayInCairo(clock());
    const spent = input.spentToday ? await input.spentToday({ userId, company, day }) : 0;
    const state: SpendState = spendState(company, spent);
    const refusal = spendRefusal(state, orderCost(order.route.departmentKeys.length));
    if (refusal) return { status: 402, body: { error: refusal, spend: state } };

    const at = clock();
    // Every order that goes out carries a thread and a revision, even one that was
    // never questioned: that is what lets a held order resume as version 2
    // instead of looking like the first attempt when he answers late.
    const base = order.thread ?? { messages: [], awaiting: false, cleared: false, revision: 0 };
    const revision = base.revision + 1;
    const thread = { ...base, revision, awaiting: false, cleared: true };
    const stages = revision > 1
      ? [...order.stages, {
          kind: "working" as const,
          label: `النسخة ${revision} من الأمر بدأت بعد كلامه مع ${company.manager.name}`,
          at,
        }]
      : order.stages;
    // What the reviewer said last time travels into the new brief, so a resumed
    // order revises the work instead of starting from a blank page.
    const previous = revision > 1 && order.review && order.review.verdict === "revise"
      ? order.review.findings.map((finding) => finding.note).join(" · ")
      : undefined;
    const started: CompanyTaskResult = {
      ...order,
      status: "working",
      stages,
      thread,
      ...(previous ? { revisionContext: previous } : {}),
    };

    await store.saveTask(userId, started);
    if (input.writeDaybook) {
      await input.writeDaybook({ company, task: started, userId, at });
    }
    if (input.queueParts) {
      await input.queueParts({ userId, company, task: started });
      return { status: 202, body: { task: started } };
    }

    let finished: CompanyTaskResult;
    try {
      finished = await runCompanyTask({
        company,
        objective: started.objective,
        notes: started.notes,
        thread: started.thread,
        revisionContext: started.revisionContext,
        userId,
        taskId: started.id,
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
        ...started,
        status: "failed",
        answer: `وقفت: ${said}`,
        stages: [...started.stages, { kind: "closed", label: "وقف قبل ما يسلّم", at: clock() }],
      };
    }

    const task = { ...finished, id: started.id };
    await store.saveTask(userId, task);
    if (input.writeDaybook) {
      await input.writeDaybook({ company, task, userId, at: clock() });
    }
    return { status: 200, body: { task } };
  }

  /**
   * One price, settled before any desk starts.
   *
   * His 14 Dec campaign asked for a final price after a discount; each desk
   * priced the shirt on its own, they disagreed (270 against 450), and the
   * reviewer refused the order - correctly, because two numbers for one shirt is
   * a real contradiction. A price the brief states is used as it is. A price the
   * company already settled is reused and named. Otherwise the manager asks him,
   * in one line, and no desk starts: a number the manager invents is exactly what
   * the reviewer exists to catch.
   */
  async function settlePrice(input: {
    company: Company;
    objective: string;
    userId: string;
  }): Promise<{ price: number | null; objective: string; question: string | null }> {
    const { company, objective } = input;
    if (!asksForPrice(objective)) return { price: null, objective, question: null };
    let price = statedPrice(objective);
    if (price === null) {
      const recent = await store.listTasks(input.userId, company.id, 10);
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
      return { price: null, objective, question: priceQuestion(company.manager.name, subjectOf(objective)) };
    }
    // The settled number is handed to every desk as a fact in the objective they
    // are given. A resumed order already carries the line, and appending it twice
    // would read as two prices.
    const objectiveWithPrice = objective.includes("السعر النهائي المتفق عليه")
      ? objective
      : `${objective}\n${agreedPriceLine(price)}`;
    return { price, objective: objectiveWithPrice, question: null };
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

    const at = clock();
    // A retried send is the order as it stands, not a second write of it: saving
    // the rebuilt task would move its stages to the retry's clock, and the day
    // book reads those stages for the desk's own timing.
    const key = normalizeIdempotencyKey(body.idempotencyKey);
    const taskId = key ? await taskIdForKey(key) : freshTaskId();
    if (key) {
      const known = (await store.listTasks(userId, company.id, 50)).find((candidate) => candidate.id === taskId);
      if (known) return { status: 200, body: { task: known } };
    }

    // The same request twice is one order. Two identical sends - a double tap, a
    // retry from a client that sends no key, a test run beside his own - used to
    // become two cards on the page waiting for the same answer, and he cannot
    // tell which one to answer. An order still waiting on him, for the same words,
    // on the same day, is the order he already has.
    const twin = (await store.listTasks(userId, company.id, 20)).find((candidate) =>
      isWaitingOnHim(candidate)
      && normalizeText(candidate.objective) === normalizeText(objective)
      && dayOf(candidate) === dayInCairo(at)
    );
    if (twin) return { status: 200, body: { task: twin } };

    // The manager talks first: an order that fits no department, or one too thin
    // to brief a desk, is a question before it is work. Nothing is spent, and
    // nothing runs until he answers on the order.
    const opening = managerOpening({ company, objective, route, at });
    if (opening) {
      const asked: CompanyTaskResult = {
        ...queuedTask({ company, taskId, objective, route, at, thread: opening }),
        status: "triage",
        answer: threadAnswer(company, opening),
        caveat: `الأمر مستني ردك على ${company.manager.name}، ومحدش اشتغل عليه ومفيش حاجة اتصرفت.`,
      };
      await store.saveTask(userId, asked);
      if (input.writeDaybook) {
        await input.writeDaybook({ company, task: asked, userId, at });
      }
      return { status: 202, body: { task: asked } };
    }

    const settled = await settlePrice({ company, objective, userId });
    if (settled.question) {
      // No desks on the order: the manager has not decided who works until the
      // price is settled, and a queued desk row would say work started when
      // nothing did. The question is on the thread, so his answer comes back to
      // the same place as every other answer to the manager.
      const thread = managerAsking({ company, text: settled.question, at });
      const held: CompanyTaskResult = {
        ...queuedTask({
          company,
          taskId,
          objective,
          route: { ...route, departmentKeys: [], reason: settled.question },
          at,
          thread,
        }),
        status: "held",
        answer: `${settled.question}\nمفيش قسم بدأ لحد ما تبعت السعر.`,
        caveat: "الأمر مستني السعر منك، ومحدش اشتغل عليه ومفيش حاجة اتصرفت.",
        thread,
      };
      await store.saveTask(userId, held);
      if (input.writeDaybook) {
        await input.writeDaybook({ company, task: held, userId, at });
      }
      return { status: 202, body: { task: held } };
    }

    return dispatchOrder(company, queuedTask({ company, taskId, objective: settled.objective, route, at }));
  }

  /**
   * He answered the manager, on the order.
   *
   * The thread is the order's own, so this is the only action that can move an
   * order that is waiting: it adds his words, the manager answers, and the order
   * goes out only when he released it in his own words. A held order resumes on
   * the same id with the revision counter one higher, and the reviewer's reason
   * travels into the new brief.
   */
  if (action === "talk") {
    const company = await store.loadCompany(userId, requestedCompanyId || undefined);
    if (!company) return fail(409, "اعمل الشركة الأول، وبعدها اتكلم مع المدير.");
    const orderId = typeof body.orderId === "string" ? body.orderId.trim() : "";
    const said = typeof body.text === "string" ? body.text.trim() : "";
    if (!orderId) return fail(400, "قولّي بتتكلم في أنهي أمر.");
    if (!said) return fail(400, "اكتب كلامك للمدير الأول.");

    const order = (await store.listTasks(userId, company.id, 100)).find((candidate) => candidate.id === orderId);
    if (!order) return fail(404, "الأمر ده مش موجود في الشركة دي.");

    const at = clock();
    const thread = order.thread ?? { messages: [], awaiting: false, cleared: false, revision: 0 };
    const reply = managerReply({ company, thread, text: said, at });
    const talked: CompanyTaskResult = {
      ...order,
      thread: reply.thread,
      notes: notesOf(reply.thread),
      answer: threadAnswer(company, reply.thread),
    };

    if (!reply.dispatch) {
      await store.saveTask(userId, talked);
      if (input.writeDaybook) {
        await input.writeDaybook({ company, task: talked, userId, at });
      }
      return { status: 200, body: { task: talked } };
    }

    // He said send it. The price is settled again on his own words: the number he
    // just gave is the one every desk gets, and an order that still asks for a
    // price without one keeps waiting instead of letting a desk invent it.
    const merged = orderObjective(order.objective, talked.notes ?? []);
    const settled = await settlePrice({ company, objective: merged, userId });
    if (settled.question) {
      const asking = managerAsking({ company, thread: reply.thread, text: settled.question, at });
      const waiting: CompanyTaskResult = {
        ...talked,
        status: "held",
        thread: asking,
        answer: threadAnswer(company, asking),
        caveat: "الأمر مستني السعر منك، ومحدش اشتغل عليه ومفيش حاجة اتصرفت.",
      };
      await store.saveTask(userId, waiting);
      if (input.writeDaybook) {
        await input.writeDaybook({ company, task: waiting, userId, at });
      }
      return { status: 200, body: { task: waiting } };
    }

    // An order that never had a department is routed again on his words plus his
    // notes, because the detail he just gave is often the thing that says which
    // desk owns it.
    const route = order.route.departmentKeys.length
      ? order.route
      : routeCompanyTask(company, merged);
    if (route.triage) {
      const unsure = managerStillUnsure({ company, thread: reply.thread, at });
      const waiting: CompanyTaskResult = { ...talked, thread: unsure, answer: threadAnswer(company, unsure) };
      await store.saveTask(userId, waiting);
      if (input.writeDaybook) {
        await input.writeDaybook({ company, task: waiting, userId, at });
      }
      return { status: 200, body: { task: waiting } };
    }

    // He said send it. An order that already ran goes out as the next revision,
    // on the same id: the thread, the stages and the reviewer's reason stay.
    return dispatchOrder(company, { ...talked, route, objective: settled.objective, status: "triage" });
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

  return fail(400, "action غير معروف. المتاح: create, companies, state, task, talk, hiring.suggest, hiring.hire, hiring.skill, schedule.create, schedule.stop, schedule.resume.");
}

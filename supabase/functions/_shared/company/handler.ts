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
import { buildCompany, CompanyInputError } from "./roster.ts";
import { routeCompanyTask } from "./routing.ts";
import { runCompanyTask } from "./run.ts";
import { orderCost, spendRefusal, spendState } from "./spend.ts";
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
    return { status: 200, body: { company, companies, tasks, day } };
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

    if (input.queueParts && !route.triage) {
      const at = clock();
      // A sender that can retry - a schedule, a slow page, a dropped
      // connection - sends an idempotency key, and the task id is derived from
      // it, so the retry lands on the same order instead of a second one.
      const key = normalizeIdempotencyKey(body.idempotencyKey);
      const queued = queuedTask({
        company,
        taskId: key ? await taskIdForKey(key) : freshTaskId(),
        objective,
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

    const task = await runCompanyTask({
      company,
      objective,
      userId,
      deps: {
        board: createMemoryBoard(),
        runMember: async (memberInput: MemberRunInput): Promise<MemberOutcome> => {
          const departmentKey = memberInput.member.id.replace(/^dept:/, "");
          const result = await runDepartment({ company, departmentKey, brief: memberInput.slot.brief });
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

    await store.saveTask(userId, task);
    if (input.writeDaybook) {
      await input.writeDaybook({ company, task, userId, at: clock() });
    }
    return { status: 200, body: { task } };
  }

  return fail(400, "action غير معروف. المتاح: create, companies, state, task.");
}

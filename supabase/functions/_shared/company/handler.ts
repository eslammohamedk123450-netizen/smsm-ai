/**
 * The company request handler, separated from the HTTP glue so it can be run
 * against a memory store in a test.
 *
 * Three actions and no more: create a company, read its state, send it a task.
 * The handler owns no prompt and no model call. A department's work arrives
 * through `runDepartment`, which in production is one ordinary agent request
 * with the department's brief, so the company spends the user's credits the
 * same way any other turn does and adds no second billing path.
 */

import { createMemoryBoard } from "../agent_team/board.ts";
import { joinTeamResults } from "../agent_team/team_run.ts";
import type { MemberRunInput } from "../agent_team/team_run.ts";
import type { MemberOutcome } from "../agent_team/types.ts";
import { queuedTask } from "./dispatch.ts";
import type { DayBook } from "./daybook.ts";
import { buildCompany, CompanyInputError } from "./roster.ts";
import { routeCompanyTask } from "./routing.ts";
import { runCompanyTask } from "./run.ts";
import type { Company, CompanyTaskResult } from "./types.ts";

import { freshTaskId, normalizeIdempotencyKey, taskIdForKey } from "./idempotency.ts";

export type CompanyStore = {
  loadCompany(userId: string): Promise<Company | null>;
  saveCompany(userId: string, company: Company): Promise<void>;
  listTasks(userId: string, limit: number): Promise<CompanyTaskResult[]>;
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

export type CompanyResponse = { status: number; body: Record<string, unknown> };

function fail(status: number, message: string): CompanyResponse {
  return { status, body: { error: message } };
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
  now?: () => string;
}): Promise<CompanyResponse> {
  const { body, userId, store, runDepartment } = input;
  const action = typeof body.action === "string" ? body.action : "";

  if (action === "create") {
    try {
      const company = buildCompany({ name: body.name, field: body.field });
      await store.saveCompany(userId, company);
      return { status: 200, body: { company } };
    } catch (error) {
      if (error instanceof CompanyInputError) return fail(400, error.message);
      throw error;
    }
  }

  if (action === "state") {
    const company = await store.loadCompany(userId);
    if (!company) return { status: 200, body: { company: null, tasks: [], day: null } };
    const tasks = await store.listTasks(userId, 20);
    const day = input.readDaybook
      ? await input.readDaybook({ company, userId, day: typeof body.day === "string" ? body.day : undefined })
      : null;
    return { status: 200, body: { company, tasks, day } };
  }

  if (action === "task") {
    const company = await store.loadCompany(userId);
    if (!company) return fail(409, "اعمل الشركة الأول، وبعدها ابعت المهمة.");

    const objective = typeof body.objective === "string" ? body.objective.trim() : "";
    let route;
    try {
      route = routeCompanyTask(company, objective);
    } catch (error) {
      if (error instanceof CompanyInputError) return fail(400, error.message);
      throw error;
    }

    if (input.queueParts && !route.triage) {
      const at = (input.now ?? (() => new Date().toISOString()))();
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
      await input.writeDaybook({ company, task, userId, at: (input.now ?? (() => new Date().toISOString()))() });
    }
    return { status: 200, body: { task } };
  }

  return fail(400, "action غير معروف. المتاح: create, state, task.");
}

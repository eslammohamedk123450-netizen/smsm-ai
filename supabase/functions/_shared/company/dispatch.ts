/**
 * The queued path: a task whose departments work after the page is gone.
 *
 * A company that only moves while the page is open is a form. So a task is
 * handed to the task queue the product already runs, one job per department,
 * and the settle pass closes the company task when every part has come back.
 * The job is an ordinary `brain_task`, which means the department's turn gets
 * the same credits, the same tools and the same approvals as any other turn;
 * the company adds the roster, the routing and the review, not a second queue.
 *
 * Everything in this file is pure. The Supabase reads and writes live in
 * `queue.ts`, so the rules here can be tested without a database.
 */

import { joinTeamResults } from "../agent_team/team_run.ts";
import type { MemberOutcome } from "../agent_team/types.ts";
import { departmentOf } from "./roster.ts";
import { closeCompanyTask, routedStage } from "./run.ts";
import { companyTeamFor } from "./team.ts";
import type { Company, CompanyTaskResult, DepartmentKey, Stage } from "./types.ts";

export type QueuedPartStatus = "queued" | "running" | "completed" | "failed" | "cancelled";

export type QueuedPart = {
  departmentKey: DepartmentKey;
  status: QueuedPartStatus;
  content: string;
  error?: string;
  calls?: number;
};

/**
 * The brief a department's own turn receives. It carries the persona because a
 * queued turn has no chat context: the brief is everything the department
 * knows, and it says out loud that the department owns one part of the job.
 */
export function partObjective(company: Company, departmentKey: DepartmentKey, objective: string): string {
  const department = departmentOf(company, departmentKey);
  return [
    `إنت ${department.agentName}، ${department.name} في ${company.name}، شركة في مجال ${company.field}.`,
    `شغلك: ${department.owns}`,
    `شخصيتك: ${department.persona}`,
    `المهمة اللي جاية من ${company.manager.name}: ${objective.trim()}`,
    "اكتب الجزء اللي يخص قسمك بس، جاهز للتسليم. متكتبش عن شغل قسم تاني، ومتقولش إن المهمة كلها خلصت.",
  ].join("\n");
}

/** Every part has reached a terminal state, so the task can be closed. */
export function partsSettled(parts: QueuedPart[]): boolean {
  if (!parts.length) return false;
  return parts.every((part) => part.status === "completed" || part.status === "failed" || part.status === "cancelled");
}

export function outcomesFromParts(company: Company, parts: QueuedPart[]): MemberOutcome[] {
  return parts.map((part) => {
    const department = company.departments.find((candidate) => candidate.key === part.departmentKey);
    const agentName = department?.agentName ?? part.departmentKey;
    const departmentName = department?.name ?? part.departmentKey;
    const status = part.status === "completed"
      ? "completed"
      : (part.status === "failed" ? "failed" : (part.status === "cancelled" ? "skipped" : "partial"));
    return {
      memberId: `dept:${part.departmentKey}`,
      memberName: `${agentName} · ${departmentName}`,
      slotKey: `dept:${part.departmentKey}`,
      status,
      content: part.content,
      calls: part.calls ?? (part.status === "queued" ? 0 : 1),
      artifactKey: `part:dept:${part.departmentKey}`,
      ...(part.error ? { error: part.error } : {}),
    };
  });
}

/** The task as he sees it the moment the departments are queued. */
export function queuedTask(input: {
  company: Company;
  taskId: string;
  objective: string;
  route: CompanyTaskResult["route"];
  at: string;
}): CompanyTaskResult {
  const { company, route } = input;
  const stages: Stage[] = [routedStage(company, route, input.at)];
  for (const key of route.departmentKeys) {
    const department = company.departments.find((candidate) => candidate.key === key);
    stages.push({
      kind: "working",
      label: `${department?.agentName ?? key} بدأ شغله`,
      at: input.at,
      departmentKey: key,
    });
  }
  const names = route.departmentKeys
    .map((key) => company.departments.find((candidate) => candidate.key === key)?.name ?? key)
    .join(" و");
  return {
    id: input.taskId,
    companyId: company.id,
    objective: input.objective,
    route,
    status: "working",
    stages,
    work: [],
    answer: [
      `الشغل بدأ في ${names}.`,
      "الأقسام بتشتغل في الخلفية، وأول ما كلها ترجع هتلاقي التسليم أو سبب وقفه هنا.",
    ].join("\n"),
    review: null,
    caveat: null,
    budget: { total: route.departmentKeys.length * 2, spent: 0, remaining: route.departmentKeys.length * 2 },
  };
}

/**
 * Close a queued task once its parts are in. Returns null while anything is
 * still running, so the caller leaves the row alone rather than closing it on
 * a half-finished job.
 */
export function settleQueuedTask(input: {
  company: Company;
  task: CompanyTaskResult;
  parts: QueuedPart[];
  at?: string;
}): CompanyTaskResult | null {
  const { company, task, parts } = input;
  if (!partsSettled(parts)) return null;
  const at = input.at ?? new Date().toISOString();

  const outcomes = outcomesFromParts(company, parts);
  const team = companyTeamFor(company, {
    departmentKeys: task.route.departmentKeys,
    objective: task.objective,
    userId: "settle",
  });
  const budget = {
    total: task.budget.total,
    spent: outcomes.reduce((sum, outcome) => sum + outcome.calls, 0),
    remaining: 0,
  };
  const joined = joinTeamResults({ team, task: task.objective, outcomes, conflicts: [], budget });
  const stages: Stage[] = [routedStage(company, task.route, at)];
  for (const outcome of outcomes) {
    const department = company.departments.find((candidate) => outcome.slotKey === `dept:${candidate.key}`);
    stages.push({
      kind: "working",
      label: `${department?.agentName ?? outcome.memberName} ${outcome.status === "completed" ? "خلّص شغله" : "ما خلصش"}`,
      at,
      departmentKey: department?.key,
      note: outcome.error,
    });
  }

  return closeCompanyTask({
    company,
    objective: task.objective,
    route: task.route,
    taskId: task.id,
    outcomes,
    conflicts: [],
    joined,
    budget,
    stages,
    runFailed: outcomes.every((outcome) => outcome.status === "failed" || outcome.status === "skipped"),
    at: () => at,
  });
}

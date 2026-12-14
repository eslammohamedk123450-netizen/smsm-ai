/**
 * One task through the company: route it, run the departments that own it,
 * then let the reviewer hold it or let it through.
 *
 * The order matters. Routing happens before any call is spent, so a task that
 * fits nobody costs nothing and waits for the manager instead of being worked
 * by a department that would only be guessing. The reviewer runs after the
 * join, so she reads one deliverable, not three sections, and she can only
 * ever hold or approve: she cannot rewrite the work herself.
 *
 * `closeCompanyTask` is the half that turns finished parts into the thing he
 * reads. It is shared with the queued path (`dispatch.ts`), where the parts are
 * worked by the task queue after the page is gone, so both paths produce the
 * same deliverable, the same review and the same words.
 */

import { TeamBudget } from "../agent_team/budget.ts";
import { runTeamTask } from "../agent_team/team_run.ts";
import type { JoinInput, MemberRunInput } from "../agent_team/team_run.ts";
import type { Conflict, JoinedResult, MemberOutcome } from "../agent_team/types.ts";
import type { TeamBoard } from "../agent_team/board.ts";
import { managerOnHold, orderObjective } from "./conversation.ts";
import { reviewCompanyWork } from "./review_gate.ts";
import { CompanyInputError } from "./roster.ts";
import { routeCompanyTask } from "./routing.ts";
import { companyTeamFor } from "./team.ts";
import type { Company, CompanyTaskResult, CompanyTaskStatus, DepartmentKey, DepartmentWork, OrderThread, RouteDecision, Stage } from "./types.ts";

export type CompanyRunDeps = {
  /** Where the run records who did what. A memory board in tests, the team board in production. */
  board: TeamBoard;
  /** Runs one department's part through the central agent loop. */
  runMember(input: MemberRunInput): Promise<MemberOutcome>;
  /** The only speaker: one deliverable, not one section per department. */
  join(input: JoinInput): JoinedResult | Promise<JoinedResult>;
  now?: () => string;
};

export function workOf(company: Company, outcomes: MemberOutcome[]): DepartmentWork[] {
  return outcomes.map((outcome) => {
    const key = (outcome.slotKey.replace(/^dept:/, "") as DepartmentKey);
    const department = company.departments.find((candidate) => candidate.key === key);
    return {
      departmentKey: key,
      departmentName: department?.name ?? outcome.memberName,
      agentName: department?.agentName ?? outcome.memberName,
      status: outcome.status,
      content: outcome.content,
      calls: outcome.calls,
      ...(outcome.error ? { error: outcome.error } : {}),
    };
  });
}

export type CloseInput = {
  company: Company;
  objective: string;
  route: RouteDecision;
  taskId: string;
  outcomes: MemberOutcome[];
  conflicts: Conflict[];
  joined: JoinedResult;
  budget: { total: number; spent: number; remaining: number };
  /** The stages already watched, ending with the last department's work. */
  stages: Stage[];
  /** True when the run itself broke, not when a department came back thin. */
  runFailed: boolean;
  /** The conversation this order already carries, if it had one. */
  thread?: OrderThread;
  /** What he added while talking to the manager. */
  notes?: string[];
  /** Why the previous version came back. Carried on the closed order. */
  revisionContext?: string;
  at: () => string;
};

export function closeCompanyTask(input: CloseInput): CompanyTaskResult {
  const { company, objective, route, outcomes, joined } = input;

  // What he reads is the joined body plus who did what. The footer names the
  // agent and the department, never the internal slot key, because the reviewer
  // checks the text he actually reads and an internal name in it is a defect.
  const work = workOf(company, outcomes);
  const attribution = work.length
    ? `شارك فيه: ${work.map((item) => `${item.agentName} · ${item.departmentName}`).join(" · ")}`
    : "";
  const deliverable = [joined.body.trim(), attribution].filter(Boolean).join("\n\n");

  const review = reviewCompanyWork({
    company,
    objective,
    joined: { ...joined, body: deliverable },
    outcomes,
    conflicts: input.conflicts,
  });
  const stages = [...input.stages, {
    kind: "review" as const,
    label: `${company.reviewer.name}: ${review.verdict === "approve" ? "التسليم عدّى" : "التسليم موقوف"}`,
    at: input.at(),
  }];

  const status: CompanyTaskStatus = input.runFailed
    ? "failed"
    : (review.verdict === "approve" ? "done" : "held");

  stages.push({
    kind: "closed",
    label: status === "done" ? "التسليم جاهز" : (status === "held" ? "مستني تعديل قبل التسليم" : "الشغل وقف"),
    at: input.at(),
  });

  const answer = status === "done"
    ? [deliverable, "", review.line].join("\n")
    : [
        status === "held" ? "الشغل مش هيتسلم كده." : "الشغل وقف قبل ما يخلص.",
        `التسليم اتوقف عند ${company.reviewer.name}، والسبب:`,
        ...review.findings.map((finding) => `- ${finding.note}`),
        "",
        "الشغل اللي وصل:",
        deliverable || "(مفيش)",
      ].join("\n");

  const caveats = [joined.caveat, status === "held" ? "التسليم موقوف لحد ما التعديل يتم." : null]
    .filter((line): line is string => Boolean(line));

  // A held order is a question, not a dead end: the manager asks him what to
  // change, on the order, quoting the reviewer's sentence. The thread travels
  // with the order, so answering it late picks up the same work.
  const thread = status === "held"
    ? managerOnHold({ company, thread: input.thread, reviewerLine: review.line, at: input.at() })
    : input.thread;

  return {
    id: input.taskId,
    companyId: company.id,
    objective,
    route,
    status,
    stages,
    work,
    answer: answer.trim(),
    review,
    caveat: caveats.length ? caveats.join(" ") : null,
    budget: input.budget,
    ...(thread ? { thread } : {}),
    ...(input.notes && input.notes.length ? { notes: input.notes } : {}),
    ...(input.revisionContext ? { revisionContext: input.revisionContext } : {}),
  };
}

export function routedStage(company: Company, route: RouteDecision, at: string): Stage {
  return {
    kind: "routed",
    label: route.triage
      ? `${company.manager.name} خد المهمة، مفيش قسم واضح`
      : `راحت على ${company.departments.find((d) => d.key === route.departmentKeys[0])?.name}`,
    at,
  };
}

export async function runCompanyTask(input: {
  company: Company;
  objective: string;
  userId: string;
  taskId?: string;
  /** What he added in the thread. Briefed to the desks, never written over the objective. */
  notes?: string[];
  /** The conversation on the order, carried through to what he reads. */
  thread?: OrderThread;
  /** Why the previous version came back, so the desks revise rather than restart. */
  revisionContext?: string;
  deps: CompanyRunDeps;
}): Promise<CompanyTaskResult> {
  const { company, deps } = input;
  const objective = typeof input.objective === "string" ? input.objective.trim() : "";
  if (!objective) throw new CompanyInputError("اكتب المهمة الأول، سطر واحد يكفي.");

  const at = deps.now ?? (() => new Date().toISOString());
  const taskId = input.taskId ?? `task_${Math.random().toString(16).slice(2, 10)}`;
  // Routing and the briefs read the order as it now stands - his words plus what
  // he told the manager - while the row keeps the objective he typed.
  const brief = [
    orderObjective(objective, input.notes),
    input.revisionContext ? `\nالنسخة اللي قبل دي اترفضت، عدّل عليها متبدأش من الأول: ${input.revisionContext}` : "",
  ].join("");
  const route = routeCompanyTask(company, brief);
  const stages: Stage[] = [routedStage(company, route, at())];

  if (route.triage) {
    return {
      id: taskId,
      companyId: company.id,
      objective,
      route,
      status: "triage",
      stages,
      work: [],
      answer: [
        `${company.manager.name} خد المهمة بدل ما قسم يخمّن.`,
        "حدد القسم اللي المفروض يمسكها، أو اكتب المهمة بشكل أوضح وأنا أبعتاها.",
      ].join("\n"),
      review: null,
      caveat: "المهمة مستنية قرار المدير، ومحدش اشتغل عليها.",
      budget: { total: 0, spent: 0, remaining: 0 },
      ...(input.thread ? { thread: input.thread } : {}),
      ...(input.notes && input.notes.length ? { notes: input.notes } : {}),
      ...(input.revisionContext ? { revisionContext: input.revisionContext } : {}),
    };
  }

  const team = companyTeamFor(company, {
    departmentKeys: route.departmentKeys,
    objective: brief,
    userId: input.userId,
  });
  const budget = new TeamBudget({ totalCalls: team.budgetCalls, memberCount: route.departmentKeys.length });

  // The clock starts before the departments run, not after: a stage written
  // after the work would report every turn as instant.
  const workStartedAt = at();
  const run = await runTeamTask({
    runId: `${taskId}`,
    team,
    task: brief,
    deps: { board: deps.board, budget, runMember: deps.runMember, join: deps.join },
  });

  for (const outcome of run.outcomes) {
    const department = company.departments.find((candidate) => outcome.slotKey === `dept:${candidate.key}`);
    stages.push({
      kind: "working",
      label: `${department?.agentName ?? outcome.memberName} ${outcome.status === "completed" ? "خلّص شغله" : "ما خلصش"}`,
      at: at(),
      departmentKey: department?.key,
      note: outcome.error,
      startedAt: workStartedAt,
      finishedAt: at(),
    });
  }

  return closeCompanyTask({
    company,
    objective,
    route,
    taskId,
    outcomes: run.outcomes,
    conflicts: run.conflicts,
    joined: run.joined,
    budget: run.budget,
    stages,
    runFailed: run.status === "failed",
    ...(input.thread ? { thread: input.thread } : {}),
    ...(input.notes && input.notes.length ? { notes: input.notes } : {}),
    ...(input.revisionContext ? { revisionContext: input.revisionContext } : {}),
    at,
  });
}

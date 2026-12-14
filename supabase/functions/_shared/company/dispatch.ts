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
import { orderObjective } from "./conversation.ts";
import { departmentOf } from "./roster.ts";
import { orderCost } from "./spend.ts";
import { employeeFor } from "./hiring.ts";
import { closeCompanyTask, routedStage } from "./run.ts";
import { companyTeamFor } from "./team.ts";
import type { Company, CompanyTaskResult, DepartmentKey, OrderThread, Stage } from "./types.ts";

export type QueuedPartStatus = "queued" | "running" | "completed" | "failed" | "cancelled";

export type QueuedPart = {
  departmentKey: DepartmentKey;
  status: QueuedPartStatus;
  content: string;
  error?: string;
  calls?: number;
  /** The queue's own claim and completion times, so a duration is measurable. */
  startedAt?: string | null;
  finishedAt?: string | null;
};

/**
 * The brief a department's own turn receives. It carries the persona because a
 * queued turn has no chat context: the brief is everything the department
 * knows, and it says out loud that the department owns one part of the job.
 */
export function partObjective(
  company: Company,
  departmentKey: DepartmentKey,
  objective: string,
  notes: string[] = [],
  revisionContext?: string,
): string {
  const department = departmentOf(company, departmentKey);
  // The desk is the lead's, but the person doing the part is whoever he hired
  // for it: a brief that names the wrong person is a brief he cannot hold
  // anyone to.
  const hire = employeeFor(company, departmentKey);
  const who = hire
    ? `إنت ${hire.name}، ${hire.role} في ${department.name} عند ${department.agentName}، في ${company.name}، شركة في مجال ${company.field}.`
    : `إنت ${department.agentName}، ${department.name} في ${company.name}، شركة في مجال ${company.field}.`;
  return [
    who,
    `شغلك: ${department.owns}`,
    `شخصيتك: ${department.persona}`,
    `المهمة اللي جاية من ${company.manager.name}: ${orderObjective(objective, notes)}`,
    ...(revisionContext ? [`النسخة اللي قبل دي اترفضت، عدّل عليها متبدأش من الأول: ${revisionContext}`] : []),
    "اكتب الجزء اللي يخص قسمك بس. متكتبش عن شغل قسم تاني، ومتقولش إن المهمة كلها خلصت.",
    "اكتب ردك في جزئين وبالترتيب:",
    "الخطة: 3 سطور بالكتير، إنت ناوي تعمل إيه في الجزء اللي يخصك.",
    "الشغل: الجزء الجاهز للتسليم نفسه.",
    "سلّم الجزء اللي تقدر عليه كامل، حتى لو الطلب كله مش في إيدك. لو جزء محتاج حاجة إنت مش بتعملها بنفسك (نشر، تصوير، بعت رسالة، حجز، رفع ملف)، اكتب اللي تقدر عليه كله، وفي آخر سطر واحد اكتب: اللي محتاج حد ينفذه: …",
    "الشغل المكتوب هو التسليم. متقولش إنك نشرت أو بعتت أو رفعت حاجة إلا لو الشغل اللي كتبته فيه الحاجة دي فعلاً.",
    // A desk that hands back a form has not delivered: on 14 Dec a real part came back as
    // «السعر: [الرقم] جنيه … الوزن: [الوزن] …» and the reviewer was right to stop it. A missing fact
    // is answered with a real proposal, not with a blank for someone else to fill.
    "لو معلومة ناقصة عندك (سعر، وزن، مقاس، تاريخ، كمية)، متسيبش مكان فاضي ومتستناش حد يملاها. اقترح قيمة حقيقية بنفسك، حطها في التسليم، وقول في نفس السطر إنها مقترحة وليه: السعر المقترح 120 جنيه لأن… وهكذا.",
    "ولو المعلومة مش عندك خالص، اكتب جملة واحدة فيها: مش عندي المعلومة. التسليم نفسه يفضل كامل ومفيهوش أي مكان فاضي ولا قوسين مستنيين حد.",
    // On 14 Dec his campaign request asked for «سعر نهائي بعد خصم عشرة في المية» and the desk wrote the
    // list price, the discount and the total. The reviewer refuses a delivery carrying more than one
    // price, and it is right to: three numbers in one offer is an argument about which one is real.
    // The request is satisfied by one final price, so the desk is told to write one.
    "لو الطلب فيه خصم أو سعر بعد خصم، سلّم سعر واحد نهائي بس: الرقم اللي العميل هيدفعه. متكتبش السعر قبل الخصم ونسبة الخصم والسعر النهائي مع بعض في نفس التسليم، لأن التسليم اللي فيه أكتر من سعر بيترفض. لو محتاج توضح إن الرقم ده بعد خصم، قولها في نفس السطر من غير رقم تاني.",
  ].join("\n");
}

const PLAN_LABEL = /^\s*الخطة\s*:?\s*/;
const WORK_LABEL = /^\s*الشغل\s*:?\s*/;

/**
 * A department's reply carries its plan and its work, so the day book can show
 * the two apart instead of guessing which sentence was which. A reply written
 * without the labels is all work and no plan: nothing is invented to fill the
 * plan column.
 */
export function splitReply(content: string): { organised: string | null; did: string } {
  const text = (content ?? "").replace(/\r\n/g, "\n").trim();
  if (!text) return { organised: null, did: "" };
  const lines = text.split("\n");
  const planAt = lines.findIndex((line) => PLAN_LABEL.test(line));
  const workAt = lines.findIndex((line) => WORK_LABEL.test(line));

  if (workAt === -1) {
    if (planAt === -1) return { organised: null, did: text };
    const plan = lines[planAt].replace(PLAN_LABEL, "") + "\n" + lines.slice(planAt + 1).join("\n");
    return { organised: plan.trim() || null, did: "" };
  }

  const before = planAt !== -1 && planAt < workAt
    ? [lines[planAt].replace(PLAN_LABEL, ""), ...lines.slice(planAt + 1, workAt)]
    : [];
  const work = [lines[workAt].replace(WORK_LABEL, ""), ...lines.slice(workAt + 1)];
  return {
    organised: before.join("\n").trim() || null,
    did: work.join("\n").trim(),
  };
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
  thread?: OrderThread;
  notes?: string[];
  revisionContext?: string;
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
    budget: {
      total: orderCost(route.departmentKeys.length),
      spent: 0,
      remaining: orderCost(route.departmentKeys.length),
    },
    ...(input.thread ? { thread: input.thread } : {}),
    ...(input.notes && input.notes.length ? { notes: input.notes } : {}),
    ...(input.revisionContext ? { revisionContext: input.revisionContext } : {}),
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
    objective: orderObjective(task.objective, task.notes),
    userId: "settle",
  });
  // What is left is arithmetic, not a constant. It used to be written as 0 on every
  // closed task, and the join reads a zero balance as "the budget ran out before the
  // work finished" - so a delivered order carried a caveat about money it never spent.
  const spent = outcomes.reduce((sum, outcome) => sum + outcome.calls, 0);
  const budget = {
    total: task.budget.total,
    spent,
    remaining: Math.max(0, task.budget.total - spent),
  };
  const joined = joinTeamResults({ team, task: task.objective, outcomes, conflicts: [], budget });
  const stages: Stage[] = [routedStage(company, task.route, at)];
  for (const outcome of outcomes) {
    const department = company.departments.find((candidate) => outcome.slotKey === `dept:${candidate.key}`);
    const part = parts.find((candidate) => candidate.departmentKey === department?.key);
    stages.push({
      kind: "working",
      label: `${department?.agentName ?? outcome.memberName} ${outcome.status === "completed" ? "خلّص شغله" : "ما خلصش"}`,
      at,
      departmentKey: department?.key,
      note: outcome.error,
      startedAt: part?.startedAt ?? null,
      finishedAt: part?.finishedAt ?? null,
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
    ...(task.thread ? { thread: task.thread } : {}),
    ...(task.notes && task.notes.length ? { notes: task.notes } : {}),
    ...(task.revisionContext ? { revisionContext: task.revisionContext } : {}),
    at: () => at,
  });
}

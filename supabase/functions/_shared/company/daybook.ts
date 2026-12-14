/**
 * The day book: what the manager ordered today, and what each desk did about it.
 *
 * The test it is built to is his, not ours: open it at 11pm and answer "what
 * did the company actually do today" in ten seconds. So the shape is one
 * headline, then the manager's orders with their times, then each desk under
 * its order with three things separated: what it was told, what it organised,
 * and what it actually did. A desk that did nothing is not an empty row, it is
 * one line at the end saying nothing happened there.
 *
 * Everything here is pure and takes a clock and a timezone, because "today" is
 * his day in Cairo and not the server's day in UTC.
 */

import { splitReply } from "./dispatch.ts";
import { isQuestionMessage } from "./conversation.ts";
import { normalizeText } from "./text.ts";
import type { Company, CompanyTaskResult, DepartmentKey, OrderThread, Stage } from "./types.ts";

export const COMPANY_TIMEZONE = "Africa/Cairo";

export type OrderStatus = "working" | "done" | "held" | "triage" | "failed";
export type DeskStatus = "queued" | "running" | "done" | "held" | "failed";

export type OrderRow = {
  id: string;
  companyId: string;
  userId: string;
  /** His day, YYYY-MM-DD in Cairo. */
  day: string;
  objective: string;
  /** The manager's instruction in his words: why this desk, or why he took it. */
  managerNote: string;
  /** The reviewer's line when she approved it. Null while it is open or when she held it. */
  reviewLine: string | null;
  status: OrderStatus;
  createdAt: string;
  closedAt: string | null;
  /**
   * The manager's conversation about this order, when there is one. A question
   * he has to answer is the most useful thing on the row, so it travels with it.
   */
  thread?: OrderThread;
};

export type AssignmentRow = {
  id: string;
  orderId: string;
  companyId: string;
  userId: string;
  day: string;
  departmentKey: DepartmentKey;
  departmentName: string;
  agentName: string;
  /** What it was told. */
  brief: string;
  /** What it organised: its own plan, when its reply carried one. Never invented. */
  organised: string | null;
  /** What it actually did: its part of the deliverable. */
  did: string;
  status: DeskStatus;
  /** The reviewer's line, when the work was held. Refusals only, by design. */
  reviewNote: string | null;
  /**
   * The reviewer's line when she approved it.
   *
   * `reviewNote` only ever holds a refusal, so an approved order had no verdict anywhere on a
   * screen: on 14 Dec an order she approved printed nothing under the reviewer line and read as a
   * hole. This is that line, and it is null unless she approved.
   */
  reviewLine: string | null;
  /** The findings the reviewer raised. Empty means he refused without naming anything. */
  reviewCodes: string[];
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
};

export type DayDesk = AssignmentRow & { departmentOrder: number };

export type DayOrder = {
  id: string;
  objective: string;
  managerNote: string;
  /** The reviewer's line when she approved the order, else null. */
  reviewLine: string | null;
  status: OrderStatus;
  createdAt: string;
  /** The clock time he reads next to the order, in Cairo. */
  time: string;
  closedAt: string | null;
  /** The manager's last sentence while he waits for an answer, or null. */
  openQuestion: string | null;
  /**
   * How many times he asked this same question today. He tapped send again
   * because the page gave him no sign the first one landed, so the duplicate
   * orders are one question that was asked more than once - shown as one card
   * with the count, not as three cards he cannot tell apart.
   */
  askedTimes: number;
  /** The line to print under the card when it was asked more than once, or null. */
  askedLine: string | null;
  /** The other orders folded into this card, kept so nothing is hidden. */
  duplicateOrderIds?: string[];
  thread?: OrderThread;
  desks: DayDesk[];
};

export type DayBook = {
  day: string;
  headline: string;
  counts: { orders: number; done: number; held: number; running: number; waiting: number };
  orders: DayOrder[];
  /** Departments with nothing to show today, named in one line rather than as rows. */
  idleDesks: Array<{ key: DepartmentKey; name: string }>;
};

const DEPARTMENT_ORDER: DepartmentKey[] = [
  "marketing", "sales", "support", "design", "development", "accounts", "hr", "legal", "admin",
];

/**
 * The nine come first in his order. A department he typed himself is not in the
 * list, and `indexOf` would put it at -1, ahead of every desk he named.
 */
function orderOf(key: DepartmentKey): number {
  const at = DEPARTMENT_ORDER.indexOf(key);
  return at < 0 ? DEPARTMENT_ORDER.length : at;
}

/** His day, not the server's. */
export function dayInCairo(iso: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: COMPANY_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** The clock time he reads next to an order, in Cairo. */
export function timeInCairo(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: COMPANY_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

const TERMINAL: OrderStatus[] = ["done", "held", "triage", "failed"];

export function isTerminal(status: OrderStatus): boolean {
  return TERMINAL.includes(status);
}

function deskStatusOf(status: string): DeskStatus {
  if (status === "completed") return "done";
  if (status === "failed" || status === "skipped") return "failed";
  if (status === "partial") return "running";
  return "running";
}

export function orderFromTask(input: {
  task: CompanyTaskResult;
  company: Company;
  userId: string;
  at: string;
}): OrderRow {
  const { task, company } = input;
  return {
    id: task.id,
    companyId: company.id,
    userId: input.userId,
    day: dayInCairo(input.at),
    objective: task.objective,
    managerNote: task.route.triage
      ? `${company.manager.name} خدها: ${task.route.reason}`
      : `${company.manager.name}: ${task.route.reason}`,
    reviewLine: null,
    status: task.status as OrderStatus,
    createdAt: input.at,
    closedAt: isTerminal(task.status as OrderStatus) ? input.at : null,
    ...(task.thread ? { thread: task.thread } : {}),
  };
}

/**
 * One row per desk the manager gave the order to. The brief is the thing that
 * desk was told, so the day book can show it without going back to the queue.
 */
export function assignmentsFromTask(input: {
  task: CompanyTaskResult;
  company: Company;
  userId: string;
  briefFor: (departmentKey: DepartmentKey) => string;
  at: string;
}): AssignmentRow[] {
  const { task, company } = input;
  const day = dayInCairo(input.at);
  return task.route.departmentKeys.map((key) => {
    const department = company.departments.find((candidate) => candidate.key === key);
    return {
      id: `${task.id}:${key}`,
      orderId: task.id,
      companyId: company.id,
      userId: input.userId,
      day,
      departmentKey: key,
      departmentName: department?.name ?? key,
      agentName: department?.agentName ?? key,
      brief: input.briefFor(key),
      organised: null,
      did: "",
      status: "queued" as DeskStatus,
      reviewNote: null,
      reviewLine: null,
      reviewCodes: [],
      startedAt: null,
      finishedAt: null,
      durationMs: null,
    };
  });
}

function stageTime(
  stages: Stage[],
  kind: Stage["kind"],
  departmentKey?: DepartmentKey,
  edge: "at" | "startedAt" | "finishedAt" = "at",
): string | null {
  const stage = stages.find((candidate) => candidate.kind === kind
    && (departmentKey === undefined || candidate.departmentKey === departmentKey));
  if (!stage) return null;
  return stage[edge] ?? (edge === "at" ? stage.at : null);
}

/**
 * Fold the finished task into the rows that were written when it was sent.
 * A desk that came back gets its did, its organised (when its reply carried a
 * plan), its times and, if it was held, the reviewer's reason. Nothing is
 * invented for a desk that never answered.
 */
export function applyTaskToDaybook(input: {
  order: OrderRow;
  assignments: AssignmentRow[];
  task: CompanyTaskResult;
  at: string;
}): { order: OrderRow; assignments: AssignmentRow[] } {
  const { task } = input;
  const approved = task.review?.verdict === "approve";
  const order: OrderRow = {
    ...input.order,
    status: task.status as OrderStatus,
    reviewLine: approved ? (task.review?.line ?? input.order.reviewLine) : null,
    closedAt: isTerminal(task.status as OrderStatus) ? input.at : null,
  };

  const assignments = input.assignments.map((row) => {
    const work = task.work.find((item) => item.departmentKey === row.departmentKey);
    if (!work) return row;
    const started = stageTime(task.stages, "working", row.departmentKey, "startedAt")
      ?? row.startedAt
      ?? stageTime(task.stages, "working", row.departmentKey)
      ?? input.at;
    const finished = work.status === "completed" || work.status === "failed"
      ? (stageTime(task.stages, "working", row.departmentKey, "finishedAt") ?? input.at)
      : null;
    const durationMs = finished ? Math.max(0, new Date(finished).getTime() - new Date(started).getTime()) : null;
    const held = task.review?.verdict === "revise";
    const split = splitReply(work.content);
    return {
      ...row,
      organised: split.organised ?? row.organised,
      did: split.did,
      // A desk whose part was written but refused by the reviewer is held, not
      // done: the row has to agree with the order above it.
      status: held && work.status === "completed" ? "held" : deskStatusOf(work.status),
      reviewNote: held ? (task.review?.findings[0]?.note ?? task.review?.line ?? null) : null,
      reviewLine: approved ? (task.review?.line ?? null) : null,
      reviewCodes: held ? (task.review?.findings ?? []).map((finding) => finding.code) : [],
      startedAt: started,
      finishedAt: finished,
      durationMs,
    };
  });

  return { order, assignments };
}

/**
 * The manager's last sentence while the order waits on him, or null. Only the
 * last one: an order that has been settled has nothing left to answer, and a
 * settled thread must not read like an open question.
 */
export function openQuestionOf(thread: OrderThread | undefined): string | null {
  if (!thread || !thread.awaiting) return null;
  // The last thing he was actually asked, not the last thing the manager said: a
  // thread that ends in "noted, 250" is waiting on a go-ahead, not on a decision
  // the report should put back in front of him as if he never gave it.
  const last = [...thread.messages].reverse().find((message) => isQuestionMessage(message));
  return last?.text.trim() || null;
}

export function buildDayView(input: {
  day: string;
  orders: OrderRow[];
  assignments: AssignmentRow[];
  departments: Array<{ key: DepartmentKey; name: string }>;
}): DayBook {
  const orders = [...input.orders].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const onePerOrder: DayOrder[] = orders.map((order) => ({
    id: order.id,
    objective: order.objective,
    managerNote: order.managerNote,
    reviewLine: order.reviewLine,
    status: order.status,
    createdAt: order.createdAt,
    time: timeInCairo(order.createdAt),
    closedAt: order.closedAt,
    openQuestion: openQuestionOf(order.thread),
    askedTimes: 1,
    askedLine: null,
    ...(order.thread ? { thread: order.thread } : {}),
    desks: input.assignments
      .filter((row) => row.orderId === order.id)
      .map((row) => ({ ...row, departmentOrder: orderOf(row.departmentKey) }))
      .sort((a, b) => a.departmentOrder - b.departmentOrder),
  }));

  const collapsed = collapseRepeats(onePerOrder);
  const counts = {
    orders: collapsed.length,
    done: orders.filter((order) => order.status === "done").length,
    held: orders.filter((order) => order.status === "held").length,
    running: orders.filter((order) => order.status === "working").length,
    waiting: orders.filter((order) => order.status === "triage").length,
  };

  const busy = new Set(input.assignments.map((row) => row.departmentKey));
  const idleDesks = input.departments
    .filter((department) => !busy.has(department.key))
    .map((department) => ({ key: department.key, name: department.name }));

  return {
    day: input.day,
    headline: headlineFor(counts),
    counts,
    orders: collapsed,
    idleDesks,
  };
}

/**
 * The same question asked more than once is one card.
 *
 * Only orders that are still waiting count: nothing ran, no desk was given the
 * work, the manager has a question standing, and the words are the same on the
 * same day. Two waiting orders that differ in any way - different words, one of
 * them with a desk on it, different days - stay two cards, because they are two
 * questions.
 */
export function collapseRepeats(orders: DayOrder[]): DayOrder[] {
  const kept: DayOrder[] = [];
  const waitingByKey = new Map<string, DayOrder>();
  for (const order of orders) {
    const key = repeatKey(order);
    const twin = key ? waitingByKey.get(key) : undefined;
    if (twin) {
      twin.askedTimes += 1;
      twin.askedLine = askedLine(twin.askedTimes, twin.desks.length ? "refused" : "asked");
      twin.duplicateOrderIds = [...(twin.duplicateOrderIds ?? []), order.id];
      continue;
    }
    if (key) waitingByKey.set(key, order);
    kept.push(order);
  }
  return kept;
}

/**
 * What makes two orders the same request.
 *
 * The words, the status, the desks that were given it, and the reviewer's own
 * sentence about each. A held order that reached the desks and came back with a
 * different reason is a different thing to tell him, so it keeps its own card -
 * the three refusals on his campaign carry three different price contradictions
 * and each one is its own fact.
 */
function repeatKey(order: DayOrder): string {
  if (order.status !== "triage" && order.status !== "held") return "";
  const desks = order.desks.map((desk) => desk.departmentKey).sort().join(",");
  const reasons = order.desks
    .map((desk) => `${normalizeText(desk.reviewNote ?? "")}:${(desk.reviewCodes ?? []).join("+")}`)
    .join("|");
  return [normalizeText(order.objective), order.status, desks, reasons].join("::");
}

/**
 * «اتسألت مرتين» reads like a person; «اتسألت 2 مرات» does not. An order that
 * reached the desks and came back was not asked again, it was refused again, and
 * the card says which one happened.
 */
export function askedLine(times: number, kind: "asked" | "refused" = "asked"): string | null {
  if (times <= 1) return null;
  const verb = kind === "refused" ? "اترفضت" : "اتسألت";
  if (times === 2) return `${verb} مرتين`;
  if (times <= 10) return `${verb} ${times} مرات`;
  return `${verb} ${times} مرة`;
}

/** The one line he reads first: the whole day in a sentence. */
export function headlineFor(counts: DayBook["counts"]): string {
  if (counts.orders === 0) return "النهاردة مفيش شغل في الشركة.";
  const parts = [`النهاردة ${counts.orders} ${counts.orders === 1 ? "أمر" : "أوامر"}`];
  // The counts count orders, so they carry the order words - the same words the
  // order rows and the 8pm message use. The desk words (خلص / شغال / متوقف) belong
  // to a desk, and mixing the two made the headline describe orders in the
  // language of desks.
  if (counts.done) parts.push(`${counts.done} اتسلّم`);
  if (counts.running) parts.push(`${counts.running} بتشتغل`);
  if (counts.held) parts.push(`${counts.held} موقوف`);
  if (counts.waiting) parts.push(`${counts.waiting} مستنية المدير`);
  return `${parts.join("، ")}.`;
}

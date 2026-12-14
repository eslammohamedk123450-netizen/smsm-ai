/**
 * The Supabase side of the day book: write the rows when an order is sent,
 * fold the finished task back into them when it closes, and read a day for the
 * page.
 *
 * The rules live in `daybook.ts` and are tested without a database. This file
 * only moves those rows in and out, and it never invents a column: a field the
 * pure layer left empty stays empty in the table.
 */

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import {
  applyTaskToDaybook,
  assignmentsFromTask,
  buildDayView,
  dayInCairo,
  orderFromTask,
} from "./daybook.ts";
import type { AssignmentRow, DayBook, OrderRow } from "./daybook.ts";
import { partObjective } from "./dispatch.ts";
import type { Company, CompanyTaskResult } from "./types.ts";

function orderColumns(order: OrderRow) {
  return {
    id: order.id,
    company_id: order.companyId,
    user_id: order.userId,
    day: order.day,
    objective: order.objective,
    manager_note: order.managerNote,
    review_line: order.reviewLine,
    status: order.status,
    created_at: order.createdAt,
    closed_at: order.closedAt,
    thread: order.thread ?? null,
  };
}

function assignmentColumns(row: AssignmentRow) {
  return {
    id: row.id,
    order_id: row.orderId,
    company_id: row.companyId,
    user_id: row.userId,
    day: row.day,
    department_key: row.departmentKey,
    department_name: row.departmentName,
    agent_name: row.agentName,
    brief: row.brief,
    organised: row.organised,
    did: row.did,
    status: row.status,
    review_note: row.reviewNote,
    review_line: row.reviewLine,
    review_codes: row.reviewCodes ?? [],
    started_at: row.startedAt,
    finished_at: row.finishedAt,
    duration_ms: row.durationMs,
  };
}

function assignmentFromColumns(row: Record<string, unknown>): AssignmentRow {
  return {
    id: String(row.id),
    orderId: String(row.order_id),
    companyId: String(row.company_id),
    userId: String(row.user_id),
    day: String(row.day),
    departmentKey: String(row.department_key) as AssignmentRow["departmentKey"],
    departmentName: String(row.department_name),
    agentName: String(row.agent_name),
    brief: String(row.brief ?? ""),
    organised: (row.organised as string | null) ?? null,
    did: String(row.did ?? ""),
    status: String(row.status) as AssignmentRow["status"],
    reviewNote: (row.review_note as string | null) ?? null,
    reviewLine: (row.review_line as string | null) ?? null,
    reviewCodes: Array.isArray(row.review_codes) ? (row.review_codes as string[]).map(String) : [],
    startedAt: (row.started_at as string | null) ?? null,
    finishedAt: (row.finished_at as string | null) ?? null,
    durationMs: row.duration_ms === null || row.duration_ms === undefined ? null : Number(row.duration_ms),
  };
}

function orderFromColumns(row: Record<string, unknown>): OrderRow {
  return {
    id: String(row.id),
    companyId: String(row.company_id),
    userId: String(row.user_id),
    day: String(row.day),
    objective: String(row.objective),
    managerNote: String(row.manager_note ?? ""),
    reviewLine: (row.review_line as string | null) ?? null,
    status: String(row.status) as OrderRow["status"],
    createdAt: String(row.created_at),
    closedAt: (row.closed_at as string | null) ?? null,
    ...(row.thread ? { thread: row.thread as OrderRow["thread"] } : {}),
  };
}

async function readOrder(client: SupabaseClient, orderId: string): Promise<OrderRow | null> {
  const { data, error } = await client.from("company_orders").select("*").eq("id", orderId).maybeSingle();
  if (error) throw new Error(`could not read the order: ${error.message}`);
  return data ? orderFromColumns(data as Record<string, unknown>) : null;
}

async function readAssignments(client: SupabaseClient, orderId: string): Promise<AssignmentRow[]> {
  const { data, error } = await client.from("company_assignments").select("*").eq("order_id", orderId);
  if (error) throw new Error(`could not read the assignments: ${error.message}`);
  return (data ?? []).map((row) => assignmentFromColumns(row as Record<string, unknown>));
}

/** Write the order and one row per desk the moment the parts are queued. */
export async function writeDaybookOrder(
  client: SupabaseClient,
  input: { company: Company; task: CompanyTaskResult; userId: string; at: string },
): Promise<void> {
  const order = orderFromTask(input);
  const assignments = assignmentsFromTask({
    ...input,
    // The stored brief is what the desk was actually told, so it carries his
    // notes and the reason a resumed order came back - not only the objective.
    briefFor: (key) =>
      partObjective(input.company, key, input.task.objective, input.task.notes ?? [], input.task.revisionContext),
  });

  const { error: orderError } = await client
    .from("company_orders")
    .upsert(orderColumns(order), { onConflict: "id" });
  if (orderError) throw new Error(`could not write the order: ${orderError.message}`);

  if (assignments.length) {
    const { error: assignmentError } = await client
      .from("company_assignments")
      .upsert(assignments.map(assignmentColumns), { onConflict: "id" });
    if (assignmentError) throw new Error(`could not write the assignments: ${assignmentError.message}`);
  }
}

/**
 * Fold a finished task into the rows written when it was sent. A task that has
 * no rows yet (an inline run, or one queued before the day book existed) gets
 * them written first, so a day is never missing work that really happened.
 */
export async function applyTaskToStoredDaybook(
  client: SupabaseClient,
  input: { company: Company; task: CompanyTaskResult; userId: string; at: string },
): Promise<void> {
  let order = await readOrder(client, input.task.id);
  let assignments = order ? await readAssignments(client, input.task.id) : [];

  if (!order || assignments.length === 0) {
    await writeDaybookOrder(client, input);
    order = await readOrder(client, input.task.id);
    assignments = await readAssignments(client, input.task.id);
  }
  if (!order) return;

  const folded = applyTaskToDaybook({ order, assignments, task: input.task, at: input.at });
  const { error: orderError } = await client
    .from("company_orders")
    .update({ status: folded.order.status, closed_at: folded.order.closedAt })
    .eq("id", folded.order.id);
  if (orderError) throw new Error(`could not close the order: ${orderError.message}`);

  if (folded.assignments.length) {
    const { error } = await client
      .from("company_assignments")
      .upsert(folded.assignments.map(assignmentColumns), { onConflict: "id" });
    if (error) throw new Error(`could not update the assignments: ${error.message}`);
  }
}

/** One day of the day book, as the page renders it. */
export async function readDaybook(
  client: SupabaseClient,
  input: { company: Company; userId: string; day?: string },
): Promise<DayBook> {
  const day = input.day ?? dayInCairo(new Date().toISOString());
  const { data: orderRows, error: orderError } = await client
    .from("company_orders")
    .select("*")
    .eq("company_id", input.company.id)
    .eq("user_id", input.userId)
    .eq("day", day)
    .order("created_at", { ascending: true });
  if (orderError) throw new Error(`could not read the day: ${orderError.message}`);

  const { data: assignmentRows, error: assignmentError } = await client
    .from("company_assignments")
    .select("*")
    .eq("company_id", input.company.id)
    .eq("user_id", input.userId)
    .eq("day", day);
  if (assignmentError) throw new Error(`could not read the day's desks: ${assignmentError.message}`);

  return buildDayView({
    day,
    orders: (orderRows ?? []).map((row) => orderFromColumns(row as Record<string, unknown>)),
    assignments: (assignmentRows ?? []).map((row) => assignmentFromColumns(row as Record<string, unknown>)),
    departments: input.company.departments.map((department) => ({ key: department.key, name: department.name })),
  });
}

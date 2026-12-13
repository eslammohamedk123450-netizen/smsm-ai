/**
 * The Supabase side of the company's clock: what is due on a tick, what a
 * company has scheduled, and the stop that leaves a reason behind.
 *
 * The rules are in `schedules.ts` and are tested without a database. This file
 * moves those rows in and out, and it never writes a stopped row without the
 * reason: the stop goes through `stopSchedule`, so the constraint in the
 * migration and the code agree by construction.
 */

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { CompanyInputError } from "./roster.ts";
import { minutesInZone, scheduleDue, stopSchedule } from "./schedules.ts";
import type { CompanySchedule } from "./schedules.ts";
import { rosterOf } from "./supabase_store.ts";
import type { Company } from "./types.ts";

function scheduleFromColumns(row: Record<string, unknown>): CompanySchedule {
  return {
    id: String(row.id),
    companyId: String(row.company_id),
    userId: String(row.user_id),
    objective: String(row.objective ?? ""),
    // Postgres hands a `time` back as HH:MM:SS.
    atTime: String(row.at_time ?? "").slice(0, 5),
    timezone: String(row.timezone ?? "Africa/Cairo"),
    status: row.status === "stopped" ? "stopped" : "active",
    stoppedReason: (row.stopped_reason as string | null) ?? null,
    stoppedAt: (row.stopped_at as string | null) ?? null,
    lastRunAt: (row.last_run_at as string | null) ?? null,
    lastTaskId: (row.last_task_id as string | null) ?? null,
    createdAt: String(row.created_at ?? ""),
    updatedAt: String(row.updated_at ?? ""),
  };
}

export type DueSchedule = { schedule: CompanySchedule; company: Company };

/**
 * The schedules whose time has come, with the company each one belongs to.
 *
 * The window is applied here rather than in SQL because it is the rule in
 * `schedules.ts` that decides what "due" means; the query only narrows to the
 * running ones.
 */
export async function dueSchedules(
  client: SupabaseClient,
  input: { now: Date; limit?: number },
): Promise<DueSchedule[]> {
  const { data, error } = await client
    .from("company_schedules")
    .select("*,companies(id,roster)")
    .eq("status", "active")
    .order("at_time", { ascending: true })
    .limit(Math.max(1, Math.min(input.limit ?? 50, 200)));
  if (error) return [];

  const due: DueSchedule[] = [];
  for (const row of (data ?? []) as Array<Record<string, unknown>>) {
    const schedule = scheduleFromColumns(row);
    const company = rosterOf(row.companies as { roster?: unknown; id?: unknown } | null);
    if (!company || company.id !== schedule.companyId) continue;
    if (!scheduleDue(schedule, { minutes: minutesInZone(input.now, schedule.timezone) })) continue;
    due.push({ schedule, company });
  }
  return due;
}

/** One company's schedules, newest first, for the page. */
export async function listSchedules(
  client: SupabaseClient,
  input: { userId: string; companyId: string },
): Promise<CompanySchedule[]> {
  const { data, error } = await client
    .from("company_schedules")
    .select("*")
    .eq("user_id", input.userId)
    .eq("company_id", input.companyId)
    .order("created_at", { ascending: false });
  if (error) throw new Error("could not read the schedules");
  return (data ?? []).map((row) => scheduleFromColumns(row as Record<string, unknown>));
}

export async function createSchedule(
  client: SupabaseClient,
  input: {
    userId: string;
    companyId: string;
    objective: string;
    atTime: string;
    timezone?: string;
  },
): Promise<CompanySchedule> {
  const objective = input.objective.trim();
  if (!objective) throw new CompanyInputError("اكتب المهمة اللي المفروض تتنفذ في الميعاد ده.");
  const { data, error } = await client
    .from("company_schedules")
    .upsert({
      company_id: input.companyId,
      user_id: input.userId,
      objective,
      at_time: input.atTime,
      timezone: input.timezone ?? "Africa/Cairo",
      status: "active",
      updated_at: new Date().toISOString(),
    }, { onConflict: "company_id,at_time,objective" })
    .select("*")
    .maybeSingle();
  if (error || !data) throw new Error("could not save the schedule");
  return scheduleFromColumns(data as Record<string, unknown>);
}

/**
 * Stop a schedule and say why. The reason is required, so a stop with no words
 * is refused here exactly as the table refuses it.
 */
export async function stopScheduleById(
  client: SupabaseClient,
  input: { userId: string; schedule: CompanySchedule; reason: unknown; at: string },
): Promise<CompanySchedule> {
  const stopped = stopSchedule(input.schedule, input.reason, input.at);
  const { data, error } = await client
    .from("company_schedules")
    .update({
      status: stopped.status,
      stopped_reason: stopped.stoppedReason,
      stopped_at: stopped.stoppedAt,
      updated_at: stopped.updatedAt,
    })
    .eq("id", stopped.id)
    .eq("user_id", input.userId)
    .select("*")
    .maybeSingle();
  if (error || !data) throw new Error("could not stop the schedule");
  return scheduleFromColumns(data as Record<string, unknown>);
}

/** Running again clears the reason, because a running schedule has none. */
export async function resumeScheduleById(
  client: SupabaseClient,
  input: { userId: string; id: string; at: string },
): Promise<void> {
  const { error } = await client
    .from("company_schedules")
    .update({ status: "active", stopped_reason: null, stopped_at: null, updated_at: input.at })
    .eq("id", input.id)
    .eq("user_id", input.userId);
  if (error) throw new Error("could not restart the schedule");
}

/** What an occurrence sent, so the run can be traced back to its order. */
export async function recordScheduleRun(
  client: SupabaseClient,
  input: { id: string; at: string; taskId: string },
): Promise<void> {
  const { error } = await client
    .from("company_schedules")
    .update({ last_run_at: input.at, last_task_id: input.taskId, updated_at: input.at })
    .eq("id", input.id);
  if (error) console.warn("A schedule ran but its run was not recorded:", input.id);
}

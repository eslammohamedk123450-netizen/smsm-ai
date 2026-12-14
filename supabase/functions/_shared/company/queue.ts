/**
 * The Supabase side of the queued path: enqueue a department's turn, and settle
 * company tasks whose parts have all come back.
 *
 * `settleOpenCompanyTasks` is what the task scheduler calls on its tick, so a
 * company task closes without the page open and without a timer of its own.
 */

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { enqueueAgentTask } from "../agent_task_queue.ts";
import { applyTaskToStoredDaybook } from "./daybook_store.ts";
import { partObjective, settleQueuedTask } from "./dispatch.ts";
import type { QueuedPart, QueuedPartStatus } from "./dispatch.ts";
import type { Company, CompanyTaskResult, DepartmentKey } from "./types.ts";

export const COMPANY_PART_JOB_TYPE = "brain_task";

/**
 * Queue one ordinary agent turn per department. The idempotency key is the
 * company task and the department, so a retried request cannot queue the same
 * department twice.
 */
export async function queueCompanyParts(
  client: SupabaseClient,
  input: { userId: string; company: Company; task: CompanyTaskResult },
): Promise<number> {
  let queued = 0;
  for (const key of input.task.route.departmentKeys) {
    const partTaskId = crypto.randomUUID();
    await enqueueAgentTask(client, {
      userId: input.userId,
      jobType: COMPANY_PART_JOB_TYPE,
      idempotencyKey: `company:${input.task.id}:${key}`.slice(0, 200),
      // The same id in the column and in the payload: the lease check reads the
      // column, and a job whose column is null can never be leased. It is fresh on
      // every dispatch, so a revision is its own run and cannot collide with the
      // run before it.
      taskId: partTaskId,
      payload: {
        user_id: input.userId,
        task_id: partTaskId,
        objective: partObjective(input.company, key, input.task.objective, input.task.notes ?? [], input.task.revisionContext),
        company_task_id: input.task.id,
        department_key: key,
        // The part is written work, and the router has to know that: without this flag a brief that
        // names work ("جهّز") and a reply written without a tool is replaced with the refusal
        // sentence, which is how two real orders came back as «ما نفّذتش الطلب ده».
        company_part: true,
      },
      maxAttempts: 2,
    });
    queued += 1;
  }
  return queued;
}

type PartJobRow = {
  status: string;
  payload: Record<string, unknown> | null;
  result: Record<string, unknown> | null;
  error_code: string | null;
  started_at?: string | null;
  completed_at?: string | null;
};

function partsFromJobs(jobs: PartJobRow[]): QueuedPart[] {
  return jobs.map((job) => {
    const payload = job.payload ?? {};
    const result = job.result ?? {};
    const content = typeof result.response === "string" ? result.response : "";
    return {
      departmentKey: String(payload.department_key ?? "") as DepartmentKey,
      status: (job.status === "queued" || job.status === "running" || job.status === "completed"
        || job.status === "failed" || job.status === "cancelled" ? job.status : "failed") as QueuedPartStatus,
      content,
      ...(job.error_code ? { error: job.error_code } : {}),
      calls: typeof result.steps_completed === "number" ? result.steps_completed : 1,
      startedAt: job.started_at ?? null,
      finishedAt: job.completed_at ?? null,
    };
  });
}

/** Close every company task whose departments have all come back. */
export async function settleOpenCompanyTasks(
  client: SupabaseClient,
  limit = 5,
): Promise<{ settled: number; stillWorking: number }> {
  const { data: rows, error } = await client
    .from("company_tasks")
    .select("id,user_id,company_id,result")
    .eq("status", "working")
    .order("created_at", { ascending: true })
    .limit(Math.max(1, Math.min(limit, 20)));
  if (error || !rows?.length) return { settled: 0, stillWorking: 0 };

  let settled = 0;
  let stillWorking = 0;
  for (const row of rows) {
    const task = row.result as CompanyTaskResult;
    // The company is read by its own id and its owner, never by the owner
    // alone: a person with two companies would otherwise settle one company's
    // task against the other company's roster.
    const { data: companyRow } = await client
      .from("companies")
      .select("id,roster")
      .eq("id", row.company_id)
      .eq("user_id", row.user_id)
      .maybeSingle();
    const roster = (companyRow?.roster as Company | undefined) ?? null;
    if (!roster) continue;
    const company: Company = companyRow?.id && companyRow.id !== roster.id
      ? { ...roster, id: String(companyRow.id) }
      : roster;

    const { data: jobs } = await client
      .from("agent_task_jobs")
      .select("status,payload,result,error_code,started_at,completed_at")
      .eq("user_id", row.user_id)
      .filter("payload->>company_task_id", "eq", task.id);

    const parts = partsFromJobs((jobs ?? []) as PartJobRow[]);
    const closed = settleQueuedTask({ company, task, parts });
    if (!closed) {
      stillWorking += 1;
      continue;
    }
    const { error: writeError } = await client
      .from("company_tasks")
      .update({ status: closed.status, result: closed })
      .eq("id", closed.id);
    if (!writeError) {
      // The day book is the reason the company is readable at 11pm, so a task
      // that closed without its rows would be a silent gap: it is written here,
      // and a failure is loud rather than swallowed.
      await applyTaskToStoredDaybook(client, {
        company,
        task: closed,
        userId: row.user_id,
        at: new Date().toISOString(),
      });
      settled += 1;
    }
  }
  return { settled, stillWorking };
}

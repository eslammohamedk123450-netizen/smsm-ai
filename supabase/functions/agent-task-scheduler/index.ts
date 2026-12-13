import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { finishAgentTask } from "../_shared/agent_task_queue.ts";
import { readBrainTaskPayload } from "../_shared/brain_task_payload.ts";
import { settleTerminalAgentTaskUsage, type AgentSettlementClient, type TerminalAgentTaskStatus } from "../_shared/agent_usage_settlement.ts";
import { buildUserTaskPrompt, readUserTaskPayload, taskReportSummary } from "../_shared/user_task_prompt.ts";
import { deliverTaskReport } from "../_shared/telegram_delivery.ts";
import { createSessionProvider, type SessionProvider } from "../telegram-webhook/session.ts";

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void };

type QueueJob = { id: string; user_id: string; task_id?: string | null; job_type: string; payload: Record<string, unknown> | null; attempt_count: number };

interface RunContext {
  supabaseUrl: string;
  serviceRoleKey: string;
  admin: any;
  workerId: string;
  sessions: SessionProvider;
  botToken: string | null;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

async function finishAndSettle(
  admin: Parameters<typeof finishAgentTask>[0],
  job: QueueJob,
  workerId: string,
  taskId: string | null,
  status: TerminalAgentTaskStatus,
  options: { result?: Record<string, unknown>; errorCode?: string; errorMessage?: string } = {},
): Promise<boolean> {
  const finished = await finishAgentTask(admin, job.id, workerId, status, options);
  if (finished && taskId) {
    const settlement = await settleTerminalAgentTaskUsage(admin as unknown as AgentSettlementClient, {
      jobId: job.id,
      taskId,
      userId: job.user_id,
      status,
    });
    if (settlement.finalized !== true) {
      console.warn("Agent task terminal billing remains pending:", String(settlement.reason ?? settlement.status ?? "unknown"));
    }
  }
  return finished;
}

/** The one thread a task keeps its own work in, so the next run continues instead of starting over. */
async function conversationForTask(
  ctx: RunContext,
  userId: string,
  taskId: string,
  title: string,
  existing: unknown,
): Promise<string | null> {
  if (typeof existing === "string" && existing.trim()) return existing;
  try {
    const created = await ctx.admin
      .from("suly_conversations")
      .insert({ user_id: userId, title: `مهمة · ${String(title ?? "").slice(0, 60)}` })
      .select("id")
      .single();
    const id = created?.data?.id;
    if (typeof id !== "string" || !id) return null;
    await ctx.admin.rpc("suly_task_attach_conversation", { p_task_id: taskId, p_conversation_id: id });
    return id;
  } catch (error) {
    console.warn("Task conversation could not be created:", (error as Error).message.slice(0, 160));
    return null;
  }
}

/**
 * One scheduled task run: the queue row is already claimed, so this does the work the person wrote
 * down, records what came back, tells them, and lets the queue finish the job. It never opens a
 * second scheduler: the task's next occurrence was already computed when it was enqueued.
 */
async function processUserTask(job: QueueJob, ctx: RunContext): Promise<void> {
  const payload = readUserTaskPayload(job);
  if (!payload) {
    await finishAndSettle(ctx.admin, job, ctx.workerId, null, "failed", {
      errorCode: "invalid_user_task_payload",
      errorMessage: "The queued task payload is incomplete or user-mismatched.",
    });
    return;
  }

  const { data: run, error: runError } = await ctx.admin.rpc("suly_task_begin_run", { p_job_id: job.id });
  if (runError || !run) {
    await finishAndSettle(ctx.admin, job, ctx.workerId, null, "failed", {
      errorCode: "task_run_missing",
      errorMessage: "This run is already finished or no longer belongs to a task.",
    });
    return;
  }

  const runId = typeof run.run_id === "string" ? run.run_id : payload.runId;
  const title = typeof run.title === "string" ? run.title : "";
  const conversationId = await conversationForTask(ctx, payload.userId, payload.taskId, title, run.conversation_id);

  const prompt = buildUserTaskPrompt({
    title,
    brief: typeof run.brief === "string" ? run.brief : payload.objective,
    cadence: typeof run.cadence === "string" ? run.cadence : "manual",
    timezone: typeof run.timezone === "string" ? run.timezone : null,
    runCount: Number(run.run_count ?? 1),
    lastSummary: typeof run.last_summary === "string" ? run.last_summary : null,
  });

  let answer = "";
  let failure = "";
  try {
    const session = await ctx.sessions.forUser(payload.userId, null);
    const response = await fetch(`${ctx.supabaseUrl}/functions/v1/ai-router`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        apikey: ctx.serviceRoleKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        conversation_id: conversationId,
        request_id: crypto.randomUUID(),
        messages: [{ role: "user", content: prompt }],
        routing_mode: "auto",
        model_profile_key: "auto",
        execution_mode: "auto",
        stream: false,
      }),
    });
    const result = await response.json().catch(() => ({}));
    const content = result?.response?.choices?.[0]?.message?.content;
    if (response.ok && typeof content === "string" && content.trim()) {
      answer = content.trim();
    } else {
      failure = `router_${response.status}`;
    }
  } catch (error) {
    failure = `transport_${(error as Error).name || "error"}`;
  }

  if (!answer) {
    await ctx.admin.rpc("suly_task_finish_run", {
      p_run_id: runId,
      p_status: "failed",
      p_summary: null,
      p_error: failure || "no_answer",
    });
    // A run that failed is still something the person should hear about: he was promised a report,
    // and silence would read as "nothing happened". One line, then the queue's own retry decides.
    await deliverTaskReport(
      { supabase: ctx.admin, botToken: ctx.botToken },
      {
        userId: payload.userId,
        taskTitle: title,
        text: "المرة دي ما كملتش. هحاول تاني في ميعادها، ولو اتكررت هقولك السبب.",
      },
    );
    await finishAndSettle(ctx.admin, job, ctx.workerId, null, "failed", {
      errorCode: failure || "user_task_failed",
      errorMessage: "The agent could not complete this run. The next run will try again.",
    });
    return;
  }

  const summary = taskReportSummary(answer);
  await ctx.admin.rpc("suly_task_finish_run", {
    p_run_id: runId,
    p_status: "completed",
    p_summary: summary,
    p_error: null,
  });

  const delivery = await deliverTaskReport(
    { supabase: ctx.admin, botToken: ctx.botToken },
    { userId: payload.userId, taskTitle: title, text: summary },
  );
  if (!delivery.delivered) {
    console.info("Task report not delivered:", delivery.reason ?? "unknown");
  }

  await finishAndSettle(ctx.admin, job, ctx.workerId, null, "completed", {
    result: {
      task_id: payload.taskId,
      run_id: runId,
      response: summary,
      delivered: delivery.delivered,
      conversation_id: conversationId,
    },
  });
}

async function processJob(job: QueueJob, ctx: RunContext): Promise<void> {
  if (job.job_type === "user_task") {
    await processUserTask(job, ctx);
    return;
  }

  if (job.job_type !== "brain_task") {
    await finishAndSettle(ctx.admin, job, ctx.workerId, job.task_id ?? null, "failed", {
      errorCode: "unsupported_job_type",
      errorMessage: "No scheduled handler is registered for this job type.",
    });
    return;
  }

  const task = readBrainTaskPayload(job);
  if (!task) {
    await finishAndSettle(ctx.admin, job, ctx.workerId, job.task_id ?? null, "failed", {
      errorCode: "invalid_brain_payload",
      errorMessage: "The queued Brain task payload is incomplete or user-mismatched.",
    });
    return;
  }

  const controller = new AbortController();
  let leaseLost = false;
  const heartbeat = setInterval(() => {
    void (async () => {
      try {
        const { data, error } = await ctx.admin.rpc("heartbeat_agent_task_job", {
          p_job_id: job.id,
          p_worker_id: ctx.workerId,
          p_lease_seconds: 180,
        });
        if (error || data !== true) {
          leaseLost = true;
          controller.abort();
        }
      } catch {
        leaseLost = true;
        controller.abort();
      }
    })();
  }, 45_000);

  try {
    const response = await fetch(`${ctx.supabaseUrl}/functions/v1/brain-router`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-suly-internal-brain-key": ctx.serviceRoleKey,
      },
      body: JSON.stringify({
        objective: task.objective,
        task_id: task.taskId,
        job_id: task.jobId,
        user_id: task.userId,
        worker_id: ctx.workerId,
        worker_attempt: job.attempt_count,
        internal_worker: true,
      }),
      signal: controller.signal,
    });

    if (leaseLost) return;
    const result = await response.json().catch(() => ({}));
    if (response.ok && result?.status === "cancelled") {
      await finishAndSettle(ctx.admin, job, ctx.workerId, task.taskId, "cancelled", {
        result: { task_id: task.taskId, response: typeof result.response === "string" ? result.response : "تم إيقاف المهمة بناءً على طلبك.", status: "cancelled" },
      });
      return;
    }
    if (!response.ok || typeof result?.response !== "string" || !result.response.trim()) {
      // The terminal job transition settles only after all provider usage rows are known.
      // Unknown usage keeps both reservations pending for late reconciliation.
      await finishAndSettle(ctx.admin, job, ctx.workerId, task.taskId, "failed", {
        errorCode: `brain_execution_http_${response.status}`,
        errorMessage: "Brain could not complete this task. Review the task details and try again.",
      });
      return;
    }

    await finishAndSettle(ctx.admin, job, ctx.workerId, task.taskId, "completed", {
      result: {
        task_id: task.taskId,
        response: result.response,
        complexity: result.complexity,
        steps_completed: result.steps_completed,
        estimated_steps: result.estimated_steps,
        capabilities: result.capabilities,
      },
    });
  } catch {
    // Leave the lease to expire on transport/runtime interruption. The bounded
    // reclaim policy will retry the task and eventually mark it failed.
  } finally {
    clearInterval(heartbeat);
  }
}

async function processBatch(jobs: QueueJob[], ctx: RunContext): Promise<void> {
  await Promise.all(jobs.map((job) => processJob(job, ctx)));
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "POST required" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) return json({ error: "Scheduler configuration is incomplete" }, 500);

  const schedulerToken = req.headers.get("x-suly-scheduler-token") ?? "";
  if (schedulerToken.length < 32) return json({ error: "Scheduler authentication required" }, 401);

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: tokenValid, error: tokenError } = await admin.rpc(
    "verify_agent_task_scheduler_token",
    { p_token: schedulerToken },
  );
  if (tokenError || tokenValid !== true) return json({ error: "Invalid scheduler authentication" }, 401);

  const { data: recoveredMediaJobs, error: mediaRecoveryError } = await admin.rpc("suly_service_recover_stale_media_jobs");
  if (mediaRecoveryError) console.error("Media job recovery check failed:", mediaRecoveryError.code ?? "database_error");
  else if (Number(recoveredMediaJobs ?? 0) > 0) console.info("Recovered stale media jobs:", Number(recoveredMediaJobs));

  // Tasks and scheduling ride this same tick: a task that came due becomes one row in the queue
  // below, then is claimed, leased, retried and settled exactly like any other queued job. There is
  // no second timer anywhere in this system.
  const { data: queuedTasks, error: tasksError } = await admin.rpc("suly_task_enqueue_due", { p_limit: 5 });
  if (tasksError) console.error("Due task check failed:", tasksError.code ?? "database_error");
  else if (Number(queuedTasks ?? 0) > 0) console.info("Queued due tasks:", Number(queuedTasks));

  const workerId = `scheduled-brain-batch-${crypto.randomUUID()}`;
  const { data, error } = await admin.rpc("claim_agent_task_jobs", {
    p_worker_id: workerId,
    p_limit: 5,
    p_lease_seconds: 180,
    p_user_id: null,
  });
  if (error) return json({ error: "Could not claim queued tasks" }, 503);

  const jobs = (data ?? []) as QueueJob[];
  const reconcileTerminalBilling = async () => {
    // Also reconcile terminal jobs created by exhausted leases or a prior
    // worker interruption. Unknown provider usage remains held for late reports.
    const { data: settlementBatch, error: settlementError } = await admin.rpc("settle_terminal_agent_task_usage_batch", {
      p_limit: 100,
    });
    if (settlementError) console.error("Terminal Agent settlement sweep failed:", settlementError.code ?? "database_error");
    else console.info("Terminal Agent settlement sweep:", settlementBatch);
  };

  if (!jobs.length) {
    EdgeRuntime.waitUntil(reconcileTerminalBilling());
    return json({ accepted: true, claimed: 0, queued_tasks: Number(queuedTasks ?? 0), status: "idle" }, 200);
  }

  const ctx: RunContext = {
    supabaseUrl,
    serviceRoleKey,
    admin,
    workerId,
    sessions: createSessionProvider({ supabaseUrl, serviceRoleKey }),
    botToken: (Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "").trim() || null,
  };

  EdgeRuntime.waitUntil((async () => {
    await processBatch(jobs, ctx);
    await reconcileTerminalBilling();
  })());
  return json({ accepted: true, claimed: jobs.length, queued_tasks: Number(queuedTasks ?? 0), status: "processing" }, 202);
});

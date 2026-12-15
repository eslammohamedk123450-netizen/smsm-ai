import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { handleCorsPreflight, withCors } from "../_shared/cors.ts";
import { claimAgentTasks, finishAgentTask, heartbeatAgentTask } from "../_shared/agent_task_queue.ts";
import { readBrainTaskPayload } from "../_shared/brain_task_payload.ts";
import { settleTerminalAgentTaskUsage, type AgentSettlementClient, type TerminalAgentTaskStatus } from "../_shared/agent_usage_settlement.ts";
import { runChatWorkJob, speakUnspokenFailures } from "../_shared/chat_work_job.ts";
import {
  documentIdForConversation,
  downloadTelegramFile,
  providerComplete,
  runDocumentSummaryJob,
  telegramFileIdForConversation,
} from "../_shared/document_summary_job.ts";
import { openPdfPages } from "../_shared/media_content.ts";
import { newestDocumentForConversation } from "../_shared/document_store.ts";
import { claimTurnDelivery, deliverWorkAnswer, type ChatWorkClient } from "../_shared/chat_work.ts";
import { deliverMessage } from "../_shared/telegram_delivery.ts";

declare const EdgeRuntime: {
  waitUntil(promise: Promise<unknown>): void;
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

async function finishAndSettle(
  admin: Parameters<typeof finishAgentTask>[0],
  jobId: string,
  workerId: string,
  userId: string,
  taskId: string | null,
  status: TerminalAgentTaskStatus,
  options: { result?: Record<string, unknown>; errorCode?: string; errorMessage?: string } = {},
): Promise<boolean> {
  const finished = await finishAgentTask(admin, jobId, workerId, status, options);
  if (finished && taskId) {
    const settlement = await settleTerminalAgentTaskUsage(admin as unknown as AgentSettlementClient, { jobId, taskId, userId, status });
    if (settlement.finalized !== true) {
      console.warn("Agent task terminal billing remains pending:", String(settlement.reason ?? settlement.status ?? "unknown"));
    }
  }
  return finished;
}

async function processOne(url: string, serviceKey: string, userId: string, userJwt: string): Promise<void> {
  // Set before the claim so the finisher always knows which job it is ending.
  let chatJobId = "";
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const workerId = `brain-worker-${crypto.randomUUID()}`;

  // One chat job is the work a plain reply handed off. It is claimed and run by the same worker, so
  // there is no second runtime for it; the person's own token is the session it runs with.
  const chatWorkDeps = {
    client: admin as never,
    supabaseUrl: url,
    serviceRoleKey: serviceKey,
    botToken: Deno.env.get("TELEGRAM_BOT_TOKEN") ?? null,
    sessionForUser: async () => ({ accessToken: userJwt }),
    finish: async (input: { status: "completed" | "failed" | "cancelled"; result?: Record<string, unknown>; errorCode?: string; errorMessage?: string }) =>
      await finishAndSettle(admin, chatJobId, workerId, userId, null, input.status, input),
    fetchImpl: fetch,
    log: (event: Record<string, unknown>) => console.log(JSON.stringify({ fn: "agent-task-worker", ...event })),
  };
  // A job the queue killed itself never ran a line of our code, so nobody spoke for it. The sweep
  // says the one sentence, once, before this wake claims anything.
  await speakUnspokenFailures(chatWorkDeps, { userId, limit: 3 }).catch(() => 0);

  const jobs = await claimAgentTasks(admin, workerId, userId, 1, 180);
  if (!jobs.length) return;
  const job = jobs[0];
  chatJobId = job.id;

  // The lease is renewed for every job type, not only brain_task.
  //
  // On 15 Dec a document summary read 379 parts of a 272,638-character book and outlived its 180 s
  // lease with nothing renewing it: the interval below used to be started inside the brain_task
  // branch, after the document_summary and chat_work early returns. The lease expired mid-book, the
  // row was requeued, and the next run started the book again. One interval, started before the
  // dispatch, cleared by the finally around it - so every early return still clears it.
  let leaseLost = false;
  const controller = new AbortController();
  const heartbeat = setInterval(() => {
    void (async () => {
      try {
        const { data, error } = await admin.rpc("heartbeat_agent_task_job", {
          p_job_id: job.id,
          p_worker_id: workerId,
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

  // The second half of a file turn: he chose "summarise it", and this reads the parts the store kept
  // and walks them. Same queue, same claim, same once-only delivery as the chat work.
  const runDocumentSummary = async (payload: Record<string, unknown>, documentId: string | null) => {
    const conversationId = typeof payload.conversation_id === "string" ? payload.conversation_id : null;
    const botToken = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? null;
    const log = (event: Record<string, unknown>) => console.log(JSON.stringify({ fn: "agent-task-worker", ...event }));
    // The whole book, not only the part the turn could carry: the file handle in the conversation
    // lets the job open the file and read the pages the turn never saw.
    // The job carries the file's identity when the channel opened it. The conversation lookup is the
    // fallback for a job opened by the old path, and it reads the row, not the message text.
    const carriedDocumentId = typeof payload.document_id === "string" ? payload.document_id : null;
    const carriedFileId = typeof payload.file_id === "string" ? payload.file_id : null;
    const fileId = carriedFileId ?? await telegramFileIdForConversation(admin, conversationId ?? "");
    const pages = fileId && botToken
      ? await downloadTelegramFile({ botToken, fileId, fetchImpl: fetch })
        .then((bytes) => (bytes ? openPdfPages(bytes) : null))
        .catch(() => null)
      : null;
    if (fileId && !pages) log({ event: "file_not_opened", job_id: job.id, file_id: fileId });
    // The turn this job delivers for. Two jobs opened for one ask on 15 Dec and both delivered,
    // because the claim was keyed on the job; the claim is taken on the turn now, and the job that
    // loses it finishes `duplicate` with the winner's id.
    const turnMessageId = typeof payload.user_message_id === "string" ? payload.user_message_id : null;
    const turnKey = conversationId && turnMessageId ? `${conversationId}:${turnMessageId}` : null;
    // The claim is taken before a single part is read, not at delivery.
    //
    // A second job for a turn that already has an owner must not spend a token: the rule is that
    // duplicate bills nothing, and tokens burned before losing a delivery claim would still have to
    // be settled somewhere. So the loser leaves here, with the winner's id on its row.
    let duplicateOwner: string | null = null;
    if (turnKey) {
      const early = await claimTurnDelivery(admin as never, { turnKey, jobId: job.id });
      if (!early.claimed) {
        log({ event: "turn_already_owned", job_id: job.id, delivered_by_job_id: early.ownerJobId });
        await finishAndSettle(admin, job.id, workerId, userId, null, "duplicate", {
          result: { delivered_by_job_id: early.ownerJobId ?? "unknown" },
        });
        return;
      }
    }
    await runDocumentSummaryJob({
      client: admin,
      complete: await providerComplete({
        supabaseUrl: url,
        serviceRoleKey: serviceKey,
        providerId: 9,
        model: "gpt-6-luna",
        fetchImpl: fetch,
      }),
      finish: async (input) => {
        // What happened decides the row. A job that lost the turn's delivery claim did not deliver,
        // and it names the job that did.
        if (duplicateOwner) {
          return await finishAndSettle(admin, job.id, workerId, userId, null, "duplicate", {
            errorCode: input.errorCode,
            errorMessage: input.errorMessage,
            result: { ...(input.result ?? {}), delivered_by_job_id: duplicateOwner },
          });
        }
        return await finishAndSettle(admin, job.id, workerId, userId, null, input.status, input);
      },
      saveProgress: async (progress) => {
        await admin
          .from("agent_task_jobs")
          .update({ payload: { ...payload, progress } })
          .eq("id", job.id);
      },
      deliver: async (text) => {
        const sent = await deliverWorkAnswer(
          {
            client: admin as unknown as ChatWorkClient,
            send: async ({ userId: owner, text: body }) =>
              await deliverMessage(
                { supabase: admin as never, botToken, fetchImpl: fetch },
                { userId: owner, text: body },
              ),
            log,
          },
          { userId: job.user_id, conversationId, jobId: job.id, text, turnKey },
        );
        if (sent.reason === "duplicate") duplicateOwner = sent.ownerJobId ?? "unknown";
        return sent;
      },
      pages,
      // The lease is extended between batches, and the run stops itself while the lease is still
      // valid rather than dying mid-read with nothing written down.
      heartbeat: async () => {
        await heartbeatAgentTask(admin, job.id, workerId, 180);
      },
      budgetMs: 150_000,
      log,
    }, {
      id: job.id,
      user_id: job.user_id,
      job_type: job.job_type,
      payload: { ...payload, document_id: documentId },
      attempt_count: job.attempt_count,
    });
  };

  if (job.job_type === "chat_work") {
    // The work block opened work, and the handle in the conversation says which kind: a file he sent
    // is summarised part by part, and everything else is the generic work. No second decision-maker:
    // the model decided to work, and the file decides the shape of the work.
    const payload = (job.payload ?? {}) as Record<string, unknown>;
    const conversationId = typeof payload.conversation_id === "string" ? payload.conversation_id : null;
    // The document row knows its conversation, so the lookup is a row and not a marker in the text.
    // The old marker scan stays as a fallback for a conversation whose rows predate the column.
    const known = conversationId
      ? await newestDocumentForConversation(admin, { userId: job.user_id, conversationId }).catch(() => null)
      : null;
    const documentId = (typeof payload.document_id === "string" ? payload.document_id : null) ??
      known?.id ??
      await documentIdForConversation(admin, conversationId ?? "");
    if (documentId) {
      await runDocumentSummary(payload, documentId);
      return;
    }
    await runChatWorkJob(chatWorkDeps, {
      id: job.id,
      user_id: job.user_id,
      job_type: job.job_type,
      payload: (job.payload ?? null) as Record<string, unknown> | null,
      attempt_count: job.attempt_count,
    });
    return;
  }

  if (job.job_type === "document_summary") {
    const payload = (job.payload ?? {}) as Record<string, unknown>;
    const documentId = typeof payload.document_id === "string" ? payload.document_id : null;
    await runDocumentSummary(payload, documentId);
    return;
  }

  if (job.job_type !== "brain_task") {
    await finishAndSettle(admin, job.id, workerId, userId, job.task_id ?? null, "failed", {
      errorCode: "unsupported_job_type",
      errorMessage: "No handler is registered for this job type.",
    });
    return;
  }

  const task = readBrainTaskPayload(job);
  if (!task || task.userId !== userId) {
    await finishAndSettle(admin, job.id, workerId, userId, job.task_id ?? null, "failed", {
      errorCode: "invalid_brain_payload",
      errorMessage: "The queued Brain task payload is incomplete or user-mismatched.",
    });
    return;
  }
  const { taskId, objective } = task;

  try {
    const response = await fetch(`${url}/functions/v1/brain-router`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${userJwt}`,
        "Content-Type": "application/json",
        "x-suly-internal-brain-key": serviceKey,
      },
      body: JSON.stringify({
        objective,
        task_id: taskId,
        job_id: job.id,
        user_id: userId,
        company_part: task.companyPart,
        worker_id: workerId,
        worker_attempt: job.attempt_count,
        internal_worker: true,
      }),
      signal: controller.signal,
    });
    if (leaseLost) return;
    const result = await response.json().catch(() => ({}));
    if (response.ok && result?.status === "cancelled") {
      await finishAndSettle(admin, job.id, workerId, userId, taskId, "cancelled", {
        result: { task_id: taskId, response: typeof result.response === "string" ? result.response : "تم إيقاف المهمة بناءً على طلبك.", status: "cancelled" },
      });
      return;
    }
    if (!response.ok || typeof result?.response !== "string" || !result.response.trim()) {
      await finishAndSettle(admin, job.id, workerId, userId, taskId, "failed", {
        errorCode: "brain_execution_failed",
        errorMessage: "Brain could not complete this task. Review the task details and try again.",
      });
      return;
    }
    await finishAndSettle(admin, job.id, workerId, userId, taskId, "completed", {
      result: {
        task_id: taskId,
        response: result.response,
        complexity: result.complexity,
        steps_completed: result.steps_completed,
        estimated_steps: result.estimated_steps,
        capabilities: result.capabilities,
      },
    });
  } finally {
    clearInterval(heartbeat);
  }
  } finally {
    clearInterval(heartbeat);
  }
}

async function handleAgentTaskWorker(req: Request): Promise<Response> {
  if (req.method !== "POST") return json({ error: "POST required" }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json({ error: "Worker configuration is incomplete" }, 500);

  // A normal authenticated user can wake only their own queued work.
  const userJwt = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!userJwt) return json({ error: "Authentication required" }, 401);
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authData, error: authError } = await admin.auth.getUser(userJwt);
  if (authError || !authData.user) return json({ error: "Invalid access token" }, 401);
  const userId = authData.user.id;

  // Supabase EdgeRuntime keeps this work alive after the HTTP response. If the
  // runtime stops it, the lease expires and a later app wake can retry safely.
  EdgeRuntime.waitUntil(processOne(url, serviceKey, userId, userJwt).catch(() => undefined));
  return json({ accepted: true, status: "processing", scope: "current_user" }, 202);
}

Deno.serve(async (req: Request) => {
  const configuredOrigins = Deno.env.get("WEB_CORS_ORIGIN") ?? "";
  const preflight = handleCorsPreflight(req, configuredOrigins);
  if (preflight) return preflight;
  let response: Response;
  try {
    response = await handleAgentTaskWorker(req);
  } catch {
    response = json({ error: "Worker request failed." }, 500);
  }
  return withCors(req, response, configuredOrigins);
});

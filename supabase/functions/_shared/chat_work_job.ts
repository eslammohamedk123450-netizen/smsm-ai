// supabase/functions/_shared/chat_work_job.ts
//
// One handed-off piece of work, run and answered.
//
// A plain turn could not do the work, so it opened a job and gave him her words. This module is the
// other half: it runs the work through the router's own agent path, and writes the answer into the
// conversation he asked in as an ordinary message. The worker and the scheduler tick both call it, so
// a wake that failed costs latency and never the work.
//
// Two rules it keeps, both learned the hard way:
//   - the answer is written once per job (request id from the job id, and suly_messages.request_id is
//     unique), so a reclaimed job that runs again cannot post a second copy;
//   - a job that ends failed still says something. Silence reads as being ignored, and a queue that
//     reclaims cleanly has said nothing at all to the person waiting.

import { chatWorkRequestId, deliverWorkAnswer, permanentDeliveryFailure, workFailureText, type ChatWorkClient } from "./chat_work.ts";
import { deliverMessage } from "./telegram_delivery.ts";

export interface ChatWorkJobRow {
  id: string;
  user_id: string;
  job_type: string;
  payload: Record<string, unknown> | null;
  attempt_count?: number;
}

export interface ChatWorkJobDeps {
  client: ChatWorkClient;
  supabaseUrl: string;
  serviceRoleKey: string;
  botToken: string | null;
  /** A real session for the account, minted by the caller that already has the service role. */
  sessionForUser: (userId: string) => Promise<{ accessToken: string } | null>;
  /** Ends the job in the queue, with the settlement the caller owns. */
  finish: (input: {
    status: "completed" | "failed" | "cancelled";
    result?: Record<string, unknown>;
    errorCode?: string;
    errorMessage?: string;
  }) => Promise<boolean>;
  /** Required: the job posts to the router and sends through Telegram, and neither may fall back to
   * the global fetch. */
  fetchImpl: typeof fetch;
  log?: (event: Record<string, unknown>) => void;
}

export interface ChatWorkRun {
  status: "completed" | "failed" | "cancelled";
  delivered: boolean;
  messageId?: string | null;
  reason?: string;
}

function payloadOf(job: ChatWorkJobRow): { conversationId: string | null; objective: string; channel: string | null } {
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  return {
    conversationId: typeof payload.conversation_id === "string" ? payload.conversation_id : null,
    objective: typeof payload.objective === "string" ? payload.objective.trim() : "",
    channel: typeof payload.channel === "string" ? payload.channel : null,
  };
}

/**
 * What the job row says about the delivery.
 *
 * The reason and the channel's own words are stored on the row, not only in a log: a row that says
 * `delivered: false` and nothing else cannot be answered afterwards, and on 16 Dec three of them
 * could not be explained without reading the function's logs.
 */
function deliveryResult(outcome: { delivered: boolean; reason?: string; detail?: string; messageId?: string | null }): Record<string, unknown> {
  return {
    delivered: outcome.delivered,
    message_id: outcome.messageId ?? null,
    delivery_reason: outcome.reason ?? null,
    delivery_detail: outcome.detail ?? null,
    delivery_attempts: 1,
    delivery_closed: outcome.delivered ? true : permanentDeliveryFailure(outcome.reason, outcome.detail),
  };
}

/** Runs the work and answers it. Never throws: a job that dies without words is the defect. */
export async function runChatWorkJob(deps: ChatWorkJobDeps, job: ChatWorkJobRow): Promise<ChatWorkRun> {
  if (typeof deps.fetchImpl !== "function") {
    throw new Error("runChatWorkJob needs an injected fetchImpl: the job must never read over the live network");
  }
  const log = deps.log ?? ((event: Record<string, unknown>) => console.log(JSON.stringify({ fn: "chat_work_job", ...event })));
  const { conversationId, objective } = payloadOf(job);
  const requestId = await chatWorkRequestId(job.id);
  const deliver = (text: string) =>
    deliverWorkAnswer(
      {
        client: deps.client,
        send: async ({ userId, text: body }) =>
          await deliverMessage(
            { supabase: deps.client as never, botToken: deps.botToken, fetchImpl: deps.fetchImpl },
            { userId, text: body },
          ),
        log,
      },
      { userId: job.user_id, conversationId, jobId: job.id, text },
    );

  if (!conversationId || !objective) {
    const spoken = await deliver(workFailureText());
    log({ event: "invalid_payload", job_id: job.id });
    await deps.finish({ status: "failed", errorCode: "invalid_chat_work_payload", errorMessage: "The job carried no conversation or no objective." });
    return { status: "failed", delivered: spoken.delivered, messageId: spoken.messageId, reason: "invalid_payload" };
  }

  let text = "";
  let failure = "";
  try {
    const session = await deps.sessionForUser(job.user_id);
    if (!session?.accessToken) throw new Error("no_session");
    const response = await deps.fetchImpl(`${deps.supabaseUrl}/functions/v1/ai-router`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        // The proof that this is the queue and not a person: a public caller cannot set it.
        "x-suly-chat-work-key": deps.serviceRoleKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        work: { job_id: job.id, conversation_id: conversationId, objective },
        conversation_id: conversationId,
        request_id: requestId,
        messages: [{ role: "user", content: objective }],
        routing_mode: "auto",
        model_profile_key: "auto",
        execution_mode: "agent",
        stream: false,
      }),
    });
    const result = await response.json().catch(() => ({}));
    const content = result?.response?.choices?.[0]?.message?.content;
    if (response.ok && typeof content === "string" && content.trim()) text = content.trim();
    else failure = `router_${response.status}`;
  } catch (error) {
    failure = `transport_${(error as Error)?.name || "error"}`;
  }

  if (!text) {
    // The work did not finish, and he is told so in her voice: the sentence the router already uses
    // for a turn that did not complete. No code, no stack trace, nobody blamed.
    const spoken = await deliver(workFailureText());
    log({ event: "work_failed", job_id: job.id, reason: failure, delivery: spoken.reason });
    await deps.finish({
      status: "failed",
      errorCode: failure || "chat_work_failed",
      errorMessage: "The work did not finish.",
      result: deliveryResult(spoken),
    });
    return { status: "failed", delivered: spoken.delivered, messageId: spoken.messageId, reason: failure || "chat_work_failed" };
  }

  const delivered = await deliver(text);
  log({ event: "work_answered", job_id: job.id, delivered: delivered.delivered, reason: delivered.reason, detail: delivered.detail });
  await deps.finish({ status: "completed", result: deliveryResult(delivered) });
  return { status: "completed", delivered: delivered.delivered, messageId: delivered.messageId, reason: delivered.reason };
}

/**
 * Speaks for the jobs that ended failed without anyone saying so.
 *
 * The queue can fail a job without running a line of our code: a worker that died for good has its
 * lease expire, and the claim function turns the exhausted job terminal. Nobody speaks on that path,
 * so this sweep does - once per job, because the delivery claim is on the row and the answer row is
 * unique on the request id. It runs on the tick, so a failure is spoken within a minute even when the
 * account never writes again.
 */
export async function speakUnspokenFailures(
  deps: ChatWorkJobDeps,
  options: { userId?: string; limit?: number } = {},
): Promise<number> {
  const log = deps.log ?? ((event: Record<string, unknown>) => console.log(JSON.stringify({ fn: "chat_work_job", ...event })));
  let rows: Array<Record<string, unknown>> = [];
  try {
    let query = deps.client
      .from("agent_task_jobs")
      .select("id, user_id, job_type, payload, attempt_count")
      .eq("job_type", "chat_work")
      .eq("status", "failed")
      .order("created_at", { ascending: true })
      .limit(options.limit ?? 5);
    if (options.userId) query = query.eq("user_id", options.userId);
    const { data, error } = await query;
    if (error || !Array.isArray(data)) return 0;
    rows = data as Array<Record<string, unknown>>;
  } catch {
    return 0;
  }
  let spoken = 0;
  for (const row of rows) {
    const payload = (row.payload ?? {}) as Record<string, unknown>;
    if (typeof payload.delivered_at === "string" && payload.delivered_at) continue;
    const job: ChatWorkJobRow = {
      id: String(row.id),
      user_id: String(row.user_id),
      job_type: "chat_work",
      payload,
      attempt_count: Number(row.attempt_count ?? 1),
    };
    const { conversationId } = payloadOf(job);
    if (!conversationId) continue;
    const delivered = await deliverWorkAnswer(
      {
        client: deps.client,
        send: async ({ userId, text }) =>
          await deliverMessage(
            { supabase: deps.client as never, botToken: deps.botToken, fetchImpl: deps.fetchImpl },
            { userId, text },
          ),
        log,
      },
      { userId: job.user_id, conversationId, jobId: job.id, text: workFailureText() },
    );
    if (delivered.delivered) spoken += 1;
  }
  if (spoken) log({ event: "failures_spoken", count: spoken });
  return spoken;
}

/**
 * Pushes the answers that were written but never reached him.
 *
 * A failed push used to be the end of it: the job closed as completed with `delivered: false`, and
 * nothing looked at it again - the queue only claims queued work, and the failure sweep only reads
 * jobs that failed. So the answer sat in the conversation and he never saw it, which is the exact
 * thing he described as "the reply stops and nothing comes back".
 *
 * One attempt per tick, and only for the jobs that can still succeed: a refusal that will never
 * succeed (a blocked bot, a deleted chat) is closed with its reason instead of being retried forever.
 */
export async function retryUndeliveredAnswers(
  deps: ChatWorkJobDeps,
  options: { limit?: number } = {},
): Promise<{ retried: number; delivered: number; closed: number }> {
  const log = deps.log ?? ((event: Record<string, unknown>) => console.log(JSON.stringify({ fn: "chat_work_job", ...event })));
  const limit = options.limit ?? 5;
  let rows: Array<Record<string, unknown>> = [];
  try {
    const { data, error } = await deps.client
      .from("agent_task_jobs")
      .select("id, user_id, job_type, payload, attempt_count, result")
      .eq("job_type", "chat_work")
      .eq("status", "completed")
      .order("completed_at", { ascending: true })
      .limit(limit * 4);
    if (error || !Array.isArray(data)) return { retried: 0, delivered: 0, closed: 0 };
    rows = data as Array<Record<string, unknown>>;
  } catch {
    return { retried: 0, delivered: 0, closed: 0 };
  }

  let retried = 0;
  let delivered = 0;
  let closed = 0;
  for (const row of rows) {
    if (retried + closed >= limit) break;
    const result = (row.result ?? {}) as Record<string, unknown>;
    if (result.delivered !== false) continue;
    if (result.delivery_closed === true) continue;
    const jobId = String(row.id);
    const userId = String(row.user_id);
    const payload = (row.payload ?? {}) as Record<string, unknown>;
    const conversationId = typeof payload.conversation_id === "string" ? payload.conversation_id : null;
    const attempts = Number(result.delivery_attempts ?? 1);
    const reason = typeof result.delivery_reason === "string" ? result.delivery_reason : null;
    const detail = typeof result.delivery_detail === "string" ? result.delivery_detail : null;
    if (!conversationId) continue;

    if (permanentDeliveryFailure(reason, detail)) {
      await writeResult(deps.client, jobId, { ...result, delivery_closed: true, delivery_closed_reason: "permanent_rejection" });
      closed += 1;
      continue;
    }

    const text = await storedAnswerText(deps.client, { userId, jobId });
    if (!text) {
      // Nothing to push: the answer was never stored. The row says so and stops being scanned.
      await writeResult(deps.client, jobId, { ...result, delivery_closed: true, delivery_closed_reason: "answer_not_stored" });
      closed += 1;
      continue;
    }

    const outcome = await deliverWorkAnswer(
      {
        client: deps.client,
        send: async ({ userId: owner, text: body }) =>
          await deliverMessage(
            { supabase: deps.client as never, botToken: deps.botToken, fetchImpl: deps.fetchImpl },
            { userId: owner, text: body },
          ),
        log,
      },
      { userId, conversationId, jobId, text },
    );
    retried += 1;
    if (outcome.delivered) {
      await writeResult(deps.client, jobId, {
        ...result,
        delivered: true,
        delivery_attempts: attempts + 1,
        delivery_closed: true,
        delivery_reason: null,
        delivery_detail: null,
      });
      delivered += 1;
      continue;
    }
    const nowPermanent = permanentDeliveryFailure(outcome.reason, outcome.detail);
    const exhausted = attempts + 1 >= 5;
    await writeResult(deps.client, jobId, {
      ...result,
      delivery_attempts: attempts + 1,
      delivery_reason: outcome.reason ?? null,
      delivery_detail: outcome.detail ?? null,
      delivery_closed: nowPermanent || exhausted,
      ...(nowPermanent || exhausted ? { delivery_closed_reason: nowPermanent ? "permanent_rejection" : "attempts_exhausted" } : {}),
    });
    if (nowPermanent || exhausted) closed += 1;
  }
  if (retried || closed) log({ event: "undelivered_swept", retried, delivered, closed });
  return { retried, delivered, closed };
}

async function writeResult(client: ChatWorkClient, jobId: string, result: Record<string, unknown>): Promise<void> {
  try {
    await client.from("agent_task_jobs").update({ result }).eq("id", jobId);
  } catch {
    // The next tick reads the row again; a lost write costs one more attempt, never a duplicate.
  }
}

/** The answer this job already wrote into the conversation, by its request id. */
async function storedAnswerText(
  client: ChatWorkClient,
  input: { userId: string; jobId: string },
): Promise<string | null> {
  try {
    const requestId = await chatWorkRequestId(input.jobId);
    const { data } = await client
      .from("suly_messages")
      .select("content")
      .eq("request_id", requestId)
      .eq("user_id", input.userId)
      .maybeSingle();
    const content = (data as { content?: unknown } | null)?.content;
    return typeof content === "string" && content.trim() ? content.trim() : null;
  } catch {
    return null;
  }
}

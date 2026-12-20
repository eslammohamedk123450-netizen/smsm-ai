import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { enqueueAgentTask, finishAgentTask } from "../_shared/agent_task_queue.ts";
import { readBrainTaskPayload } from "../_shared/brain_task_payload.ts";
import { settleTerminalAgentTaskUsage, type AgentSettlementClient, type TerminalAgentTaskStatus } from "../_shared/agent_usage_settlement.ts";
import { retryUndeliveredAnswers, runChatWorkJob } from "../_shared/chat_work_job.ts";
import { runQueuedDocumentSummary } from "../_shared/document_summary_runner.ts";
import { newestDocumentForConversation } from "../_shared/document_store.ts";
import { buildUserTaskPrompt, readUserTaskPayload, taskReportSummary } from "../_shared/user_task_prompt.ts";
import { runDirectTurn } from "../_shared/direct_turn.ts";
import { deliverMessage, deliverTaskReport, type TelegramDeliveryClient } from "../_shared/telegram_delivery.ts";
import { reminderRunOutcome } from "../_shared/reminder_run.ts";
import { claimAgentJob, releaseAgentJobClaim, requeueAgentTaskJob } from "../_shared/job_claim.ts";
import {
  buildAlertText,
  buildPauseText,
  cursorOf,
  gmailQueryFor,
  newForRule,
  readMessages,
  ruleMatches,
  shapeOf,
  seenIdsOf,
  type MailMessage,
  type MailRule,
} from "../_shared/mail_watch.ts";
import { gmailExecutorFor } from "../ai-router/skills/gmail/executor.ts";
import { GMAIL_READ_SLUGS } from "../ai-router/skills/gmail/skills.ts";
import { createSessionProvider, type SessionProvider } from "../telegram-webhook/session.ts";
// The company's tasks ride on this queue: their departments are ordinary
// brain_task jobs, and a company task is closed here once every part is in.
// This is the one point of coordination with the company lane; it adds no timer.
import { settleOpenCompanyTasks } from "../_shared/company/queue.ts";
import { buildDailyReport } from "../_shared/company/report.ts";
import { readDaybook } from "../_shared/company/daybook_store.ts";
import { cairoClock, reportWindowOpen, sendCompanyReport } from "../_shared/company/report_delivery.ts";
import { spendState } from "../_shared/company/spend.ts";
import { spentToday } from "../_shared/company/spend_store.ts";
import { dueSchedules, recordScheduleRun, stopScheduleById } from "../_shared/company/schedules_store.ts";
import { occurrenceKeyFor } from "../_shared/company/schedules.ts";
import { handleCompanyRequest } from "../_shared/company/handler.ts";
import { supabaseCompanyStore } from "../_shared/company/supabase_store.ts";
import { queueCompanyParts } from "../_shared/company/queue.ts";
import { writeDaybookOrder } from "../_shared/company/daybook_store.ts";
import type { Company } from "../_shared/company/types.ts";

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void };

type QueueJob = { id: string; user_id: string; task_id?: string | null; job_type: string; payload: Record<string, unknown> | null; attempt_count: number };

export interface RunContext {
  supabaseUrl: string;
  serviceRoleKey: string;
  admin: any;
  workerId: string;
  sessions: SessionProvider;
  botToken: string | null;
}

/**
 * Which function owns a queued job, decided in one place and tested by name.
 *
 * "worker" is the agent-task-worker's job: it is the only function that opens a document, reads its
 * pages and calls the summariser with the text. On 15 Dec at 20:33 a file turn was answered
 * «الرجاء إرسال رابط ملف «كتاب إدارة الأعمال.pdf» لتتمكن من تلخيصه» because this fallback tick ran a
 * chat_work job itself, through the generic agent route and a free model that had nothing to read.
 * A second way to run the work is a second answer, so the tick wakes the worker instead.
 */
export type JobRoute = "chat_work" | "worker" | "user_task" | "mail_check" | "brain_task" | "unsupported";

export function jobRoute(jobType: string): JobRoute {
  switch (jobType) {
    case "chat_work":
      return "chat_work";
    case "document_summary":
      // Owned by the worker. This function only wakes it.
      return "worker";
    case "memory_judgement":
      // The write a turn could not wait for. Same owner, same wake: the worker asks the model and
      // writes the row, and this function never judges anything itself.
      return "worker";
    case "user_task":
      return "user_task";
    case "mail_check":
      return "mail_check";
    case "brain_task":
      return "brain_task";
    default:
      return "unsupported";
  }
}

/**
 * Wake the worker for one user, with that user's own access token.
 *
 * The worker accepts only a real user token: a service key would let this tick wake every account's
 * work, which is not what a fallback for one queued job may do.
 */
export async function wakeWorkerForUser(
  input: { supabaseUrl: string; accessToken: string | null },
  fetchImpl: typeof fetch,
): Promise<boolean> {
  const token = input.accessToken;
  if (!token) return false;
  // Before the try: the catch turns a failed wake into "false, the next tick carries it", which is
  // right for a network error and wrong for a caller that never said how to reach the worker.
  if (typeof fetchImpl !== "function") {
    throw new Error("wakeWorkerForUser needs an injected fetchImpl: a wake must never read over the live network");
  }
  try {
    const response = await fetchImpl(`${input.supabaseUrl}/functions/v1/agent-task-worker`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ scope: "current_user" }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/** Hand a job back to the worker that owns it: wake it, then release our own claim. */
export async function handJobToWorker(
  job: { id: string; user_id: string },
  ctx: RunContext,
  fetchImpl: typeof fetch,
): Promise<boolean> {
  if (typeof fetchImpl !== "function") {
    throw new Error("handJobToWorker needs an injected fetchImpl: a wake must never read over the live network");
  }
  const session = await ctx.sessions.forUser(job.user_id, null).catch(() => null);
  // The row goes back FIRST, then the worker is woken.
  //
  // The batch claim this tick took is not the worker's: the row is running, locked and leased to us.
  // A worker woken against a running row cannot claim it, so waking first made the wake useless and
  // left the row running for the rest of its 180 s lease with nothing behind it, blocking its whole
  // lane - which is what happened on 15 Dec at 20:49. Queue first, wake second.
  await requeueAgentTaskJob(ctx.admin, { jobId: job.id, workerId: ctx.workerId });
  await releaseAgentJobClaim(ctx.admin, { jobId: job.id, workerId: ctx.workerId });
  return await wakeWorkerForUser(
    { supabaseUrl: ctx.supabaseUrl, accessToken: session?.accessToken ?? null },
    fetchImpl,
  );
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
/**
 * The conversation he actually talks to her in, when the account has one.
 *
 * Read from the link the channel already keeps: telegram_links says who he is, telegram_chats says
 * which conversation. Both are rows the delivery path already trusts, so this adds no new lookup.
 */
export async function chatConversationFor(ctx: RunContext, userId: string): Promise<string | null> {
  try {
    const link = await ctx.admin
      .from("telegram_links")
      .select("telegram_user_id")
      .eq("user_id", userId)
      .limit(1);
    const telegramUserId = (Array.isArray(link?.data) ? link.data[0] : link?.data)?.telegram_user_id;
    if (telegramUserId === undefined || telegramUserId === null) return null;
    // A person has one telegram_chats row per chat the bot has seen him in - his own, and any group
    // he has talked to her in. The newest one that carries a conversation is the one to use; without
    // the order the row that comes back is whatever the planner likes, and a reminder about drinking
    // water could be stamped into a family group for good.
    const chat = await ctx.admin
      .from("telegram_chats")
      .select("conversation_id, updated_at")
      .eq("telegram_user_id", telegramUserId)
      .not("conversation_id", "is", null)
      .order("updated_at", { ascending: false })
      .limit(1);
    const conversationId = (Array.isArray(chat?.data) ? chat.data[0] : chat?.data)?.conversation_id;
    return typeof conversationId === "string" && conversationId.trim() ? conversationId : null;
  } catch {
    return null;
  }
}

export async function conversationForTask(
  ctx: RunContext,
  userId: string,
  taskId: string,
  title: string,
  existing: unknown,
  kind: string,
): Promise<string | null> {
  if (typeof existing === "string" && existing.trim()) return existing;
  // A reminder belongs in the chat he talks to her in; a task does not. On 16 Dec at 00:20 a reminder
  // he asked for in his own thread ran into a conversation this function had just created
  // (`74dcd212`) and was written there, delivered nowhere. But the stamp is permanent, so a recurring
  // task that borrowed his chat would go on writing its reports into it for good - the chat is only
  // for reminders, and everything else keeps the thread it has always had.
  const chat = kind === "reminder" ? await chatConversationFor(ctx, userId) : null;
  if (chat) {
    try {
      await ctx.admin.rpc("suly_task_attach_conversation", { p_task_id: taskId, p_conversation_id: chat });
    } catch {
      // Still the right place to answer, even if the row could not be stamped.
    }
    return chat;
  }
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
  // Read before the conversation is chosen: what a task is decides where it may write.
  const { data: kindRow } = await ctx.admin.from("user_tasks").select("kind").eq("id", payload.taskId).maybeSingle();
  const taskKind = String((kindRow as { kind?: string } | null)?.kind ?? "");
  const conversationId = await conversationForTask(ctx, payload.userId, payload.taskId, title, run.conversation_id, taskKind);

  // A reminder is not a task. Measured on 16 Dec: «بعد ٤ دقايق قوليلي أتصل بأمي» became a task whose
  // run handed the brief to a model, which tried to make the call and failed for want of a calling
  // tool. He asked to be reminded to call, not to have her call. A reminder's run delivers its title
  // and nothing else: no model is asked for its words, and the line the run records, the line
  // delivered to his chat and the line the job reports are one string (reminder_run.ts).
  if (taskKind === "reminder") {
    const outcome = reminderRunOutcome(title);
    await ctx.admin.rpc("suly_task_finish_run", {
      p_run_id: runId,
      p_status: "completed",
      p_summary: outcome.summary,
      p_error: null,
    });
    const delivery = await deliverTaskReport(
      { supabase: ctx.admin, botToken: ctx.botToken, fetchImpl: fetch },
      { userId: payload.userId, taskTitle: title, text: outcome.delivered },
    );
    if (!delivery.delivered) console.info("Reminder not delivered:", delivery.reason ?? "unknown");
    await finishAndSettle(ctx.admin, job, ctx.workerId, null, "completed", {
      result: {
        task_id: payload.taskId,
        run_id: runId,
        response: outcome.response,
        delivered: delivery.delivered,
        conversation_id: conversationId,
        reminder: true,
      },
    });
    return;
  }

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
  // The direct path first, and the model decides what kind of brief this is. A brief that is
  // writing is answered on the same path a chat message takes; a brief that needs a tool is
  // refused there, and the router below still has the tools, so the work is not lost in the
  // migration. A direct failure falls back too: a scheduled run exists to get the work done,
  // and nobody is waiting on it in real time to be told the fast path was down.
  const direct = await runDirectTurn(
    { supabaseUrl: ctx.supabaseUrl, serviceRoleKey: ctx.serviceRoleKey, fetchImpl: fetch },
    {
      userId: payload.userId,
      conversationId,
      message: prompt,
      history: await taskHistory(ctx, conversationId),
    },
  );
  if (direct.kind === "answered" && direct.text.trim()) {
    answer = direct.text.trim();
  } else if (direct.kind === "failed") {
    failure = `direct_${direct.reason}`;
  }

  if (!answer) try {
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
      { supabase: ctx.admin, botToken: ctx.botToken, fetchImpl: fetch },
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
    { supabase: ctx.admin, botToken: ctx.botToken, fetchImpl: fetch },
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


/** How many matched messages one rule may act on in a single check. A noisy sender must not turn
 *  one check into twenty messages. */
const MAIL_PER_RULE_PER_CHECK = 3;

/** One account's mail, read once, filtered for every rule that account has. */
async function processMailCheck(job: QueueJob, ctx: RunContext): Promise<void> {
  const userId = typeof job.payload?.user_id === "string" ? job.payload.user_id : "";
  if (!userId || userId !== job.user_id) {
    await finishAndSettle(ctx.admin, job, ctx.workerId, null, "failed", {
      errorCode: "invalid_mail_check_payload",
      errorMessage: "The queued mail check does not belong to the account it names.",
    });
    return;
  }

  const { data: ruleRows } = await ctx.admin.rpc("suly_mail_rules_for", { p_user_id: userId });
  const rules = (Array.isArray(ruleRows) ? ruleRows : []).filter((row: MailRule) => row.state === "active") as MailRule[];
  if (!rules.length) {
    await finishAndSettle(ctx.admin, job, ctx.workerId, null, "completed", { result: { checked: 0, rules: 0 } });
    return;
  }

  // Every rule's own place in the mailbox: the batch starts at the oldest one, so no rule loses
  // messages because a sibling rule was created later.
  let oldest = Number.POSITIVE_INFINITY;
  for (const rule of rules) {
    const at = rule.cursor_at ? Date.parse(rule.cursor_at) : Number.NaN;
    if (Number.isFinite(at) && at < oldest) oldest = at;
  }
  const cursorSeconds = Number.isFinite(oldest) ? Math.floor(oldest / 1000) : null;

  let messages: MailMessage[] = [];
  let rawShape: string[] = [];
  let failure: "no_connection" | "failed" | null = null;
  let note = "";
  try {
    // The list the gmail skills themselves are built from, not the catalog helper's list: the
    // checker stands on the same allowlist as the live read path, so it cannot pass here and be
    // refused in production. Listing mail is all it may do.
    const slug = "GMAIL_FETCH_EMAILS";
    if (!GMAIL_READ_SLUGS.has(slug)) throw new Error("tool_not_allowed");
    const execute = await gmailExecutorFor(ctx.admin);
    const answer = await execute(userId, slug, {
      query: gmailQueryFor(cursorSeconds),
      max_results: 25,
    });
    if (answer.ok) {
      messages = readMessages(answer.data);
      // Kept in the job result, content-free: the first real answer is how the shape tests stop
      // being guesses.
      rawShape = shapeOf(answer.data);
    }
    else {
      note = String(answer.error ?? "").slice(0, 120);
      failure = note.includes("not_connected") ? "no_connection" : "failed";
    }
  } catch (error) {
    note = (error as Error).message.slice(0, 120);
    failure = "failed";
  }

  if (failure) {
    // A monitor that stops watching silently is worse than no monitor: he hears it once, and the
    // rule records that it stopped instead of looking alive.
    for (const rule of rules) {
      await ctx.admin.rpc("suly_mail_rule_report", {
        p_rule_id: rule.id,
        p_status: failure,
        p_note: note,
        p_cursor_at: null,
        p_seen_ids: [],
      });
      await deliverMessage(
        { supabase: ctx.admin, botToken: ctx.botToken, fetchImpl: fetch },
        { userId, text: buildPauseText({ rule, status: failure, note }) },
      );
    }
    await finishAndSettle(ctx.admin, job, ctx.workerId, null, "completed", {
      result: { checked: 0, rules: rules.length, status: failure },
    });
    return;
  }

  const batchCursor = cursorOf(messages);
  const seen = seenIdsOf(messages);
  let alerted = 0;

  for (const rule of rules) {
    const fresh = newForRule(rule, messages).filter((message) => ruleMatches(rule, message));
    let acted = 0;
    for (const message of fresh.slice(0, MAIL_PER_RULE_PER_CHECK)) {
      const { data: cap } = await ctx.admin.rpc("suly_mail_alert_take", { p_rule_id: rule.id });
      const decision = (cap ?? {}) as { allowed?: boolean; reason?: string; limit?: number };
      if (decision.allowed !== true) {
        const why = decision.reason === "hour_cap"
          ? "وقفتها مؤقتًا لأنها كترت أكتر من خمس مرات في الساعة."
          : decision.reason === "day_cap"
            ? "وقفتها مؤقتًا لأنها وصلت حد العشرين في اليوم."
            : "وقفتها مؤقتًا لأن حسابك وصل حد التنبيهات في اليوم.";
        await deliverMessage(
          { supabase: ctx.admin, botToken: ctx.botToken, fetchImpl: fetch },
          { userId, text: `«${rule.name}» ${why}
لما تحب ترجعها، قول «شغّل مراقبة ${rule.name}».` },
        );
        break;
      }

      let body: string | null = null;
      if (rule.action === "summarise" || rule.action === "draft") {
        body = await askForMailHelp(ctx, userId, rule, message);
      }
      const text = buildAlertText({ rule, message, body });
      const delivery = await deliverMessage(
        { supabase: ctx.admin, botToken: ctx.botToken, fetchImpl: fetch },
        { userId, text },
      );
      await ctx.admin.rpc("suly_mail_alert_record", {
        p_rule_id: rule.id,
        p_message_id: message.id,
        p_subject: message.subject,
        p_from_address: message.from,
        p_received_at: message.receivedAt,
        p_action: rule.action,
        p_delivered: delivery.delivered,
        p_note: delivery.reason ?? null,
      });
      acted += 1;
      alerted += 1;
    }

    await ctx.admin.rpc("suly_mail_rule_report", {
      p_rule_id: rule.id,
      p_status: "ok",
      p_note: acted ? `acted_on:${acted}` : null,
      p_cursor_at: batchCursor,
      p_seen_ids: seen,
    });
  }

  await finishAndSettle(ctx.admin, job, ctx.workerId, null, "completed", {
    result: { checked: messages.length, rules: rules.length, alerted, shape: rawShape },
  });
}

/**
 * The task's own thread, so a direct-path run continues the conversation the router used to carry.
 * Best effort: a task with no conversation yet simply starts from its brief.
 */
async function taskHistory(
  ctx: RunContext,
  conversationId: string | null,
): Promise<{ role: "user" | "assistant"; content: string }[]> {
  if (!conversationId) return [];
  const { data } = await ctx.admin
    .from("suly_messages")
    .select("role,content")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(12);
  const rows = Array.isArray(data) ? data : [];
  return rows
    .filter((row: { role?: string; content?: string }) => row.role === "user" || row.role === "assistant")
    .reverse()
    .map((row: { role: "user" | "assistant"; content: string }) => ({ role: row.role, content: row.content }));
}

/** A summary or a draft is one model call, on the same route a chat message takes. */
async function askForMailHelp(
  ctx: RunContext,
  userId: string,
  rule: MailRule,
  message: MailMessage,
): Promise<string | null> {
  const ask = rule.action === "draft"
    ? "اكتب مسودة رد قصيرة على الإيميل ده بالمصري، جاهزة للمراجعة. اكتب المسودة بس، من غير شرح."
    : "لخّص الإيميل ده في سطرين بالمصري: مين بيقول إيه، وإيه المطلوب مني.";
  const words = `${ask}\n\nمن: ${message.from}\nالموضوع: ${message.subject}\n\n${message.snippet}`;

  // The direct path first. A summary or a draft is writing, and writing is what the new path does,
  // so this surface reaches the same file the chat door reaches instead of the router.
  // The router call below survives only as the migration's fallback, for an ask the direct path
  // refuses. Since v86 that refusal is the model's own TOOL verdict, not a word list.
  const direct = await runDirectTurn(
    { supabaseUrl: ctx.supabaseUrl, serviceRoleKey: ctx.serviceRoleKey, fetchImpl: fetch },
    { userId, conversationId: null, message: words },
  );
  if (direct.kind === "answered") return direct.text.slice(0, 1500);
  if (direct.kind === "failed") return null;

  try {
    const session = await ctx.sessions.forUser(userId, null);
    const response = await fetch(`${ctx.supabaseUrl}/functions/v1/ai-router`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        apikey: ctx.serviceRoleKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        request_id: crypto.randomUUID(),
        messages: [{ role: "user", content: words }],
        routing_mode: "auto",
        model_profile_key: "auto",
        execution_mode: "auto",
        stream: false,
      }),
    });
    const result = await response.json().catch(() => ({}));
    const content = result?.response?.choices?.[0]?.message?.content;
    return typeof content === "string" && content.trim() ? content.trim().slice(0, 1500) : null;
  } catch {
    return null;
  }
}

async function processJob(job: QueueJob, ctx: RunContext): Promise<void> {
  // Before any handler runs: one claim per job, keyed on the job id. A lease that expires hands the
  // same job to a second worker, and without this the second worker runs the whole turn again - two
  // model calls, two answers, one person. The delivery claim covers the message; this covers the
  // generation that happens before there is a message to cover.
  const claim = await claimAgentJob(ctx.admin, {
    jobId: job.id,
    kind: job.job_type,
    workerId: ctx.workerId,
    userId: job.user_id,
  });
  if (claim.error) {
    // An unread claim is not permission to run. The queue's own retry comes back and asks again.
    console.error("Job claim could not be read:", job.id, claim.error);
    await finishAndSettle(ctx.admin, job, ctx.workerId, job.task_id ?? null, "failed", {
      errorCode: "job_claim_unavailable",
      errorMessage: "The job claim could not be read, so the job did not run.",
    });
    return;
  }
  if (!claim.claimed) {
    // Someone else already has it. Closing the row here is what stops the second run, and the answer
    // the first worker produced stays the only answer.
    console.info("Job already claimed; not running it again:", job.id, claim.claimedBy ?? "unknown");
    await finishAndSettle(ctx.admin, job, ctx.workerId, job.task_id ?? null, "completed", {
      result: { duplicate: true, claimed_by: claim.claimedBy, claimed_at: claim.claimedAt },
    });
    return;
  }
  if (job.job_type === "chat_work") {
    // The work a plain reply handed off. The worker normally takes it the moment it is opened; this
    // tick is what carries it when that wake never landed. It wakes the worker rather than running
    // the work here, because only the worker knows that a file turn is a document summary.
    if (await handJobToWorker(job, ctx, fetch)) {
      console.info("chat_work handed to the worker:", job.id);
      return;
    }
    // The wake did not land. He is owed a reply, so the work runs here after all rather than waiting.
    const session = await ctx.sessions.forUser(job.user_id, null);
    const deps = {
      client: ctx.admin,
      supabaseUrl: ctx.supabaseUrl,
      serviceRoleKey: ctx.serviceRoleKey,
      botToken: ctx.botToken,
      sessionForUser: async () => (session?.accessToken ? { accessToken: session.accessToken } : null),
      finish: async (input: { status: "completed" | "failed" | "cancelled"; result?: Record<string, unknown>; errorCode?: string; errorMessage?: string }) =>
        await finishAndSettle(ctx.admin, job, ctx.workerId, job.task_id ?? null, input.status, input),
      fetchImpl: fetch,
      log: (event: Record<string, unknown>) => console.log(JSON.stringify({ fn: "agent-task-scheduler", ...event })),
    };
    await runChatWorkJob(deps, {
      id: job.id,
      user_id: job.user_id,
      job_type: job.job_type,
      payload: job.payload,
      attempt_count: job.attempt_count,
    });
    return;
  }

  if (job.job_type === "document_summary") {
    // The summary a file turn opened. The worker normally takes it the moment it is opened; this tick
    // is what carries a book that was handed back between runs, and what keeps a queued summary from
    // being called an unsupported job type. The parts are claimed one at a time inside, so two ticks
    // never read the same range.
    const payload = (job.payload ?? {}) as Record<string, unknown>;
    const conversationId = typeof payload.conversation_id === "string" ? payload.conversation_id : null;
    const carried = typeof payload.document_id === "string" ? payload.document_id : null;
    const known = !carried && conversationId
      ? await newestDocumentForConversation(ctx.admin, { userId: job.user_id, conversationId }).catch(() => null)
      : null;
    await runQueuedDocumentSummary({
      client: ctx.admin,
      supabaseUrl: ctx.supabaseUrl,
      serviceRoleKey: ctx.serviceRoleKey,
      fetchImpl: fetch,
      botToken: ctx.botToken,
      workerId: ctx.workerId,
      job: { id: job.id, user_id: job.user_id, payload, attempt_count: job.attempt_count },
      documentId: carried ?? known?.id ?? null,
      finishJob: async (input) =>
        await finishAndSettle(ctx.admin, job, ctx.workerId, job.task_id ?? null, input.status, input),
      heartbeat: async () => {
        await ctx.admin.rpc("heartbeat_agent_task_job", {
          p_job_id: job.id,
          p_worker_id: ctx.workerId,
          p_lease_seconds: 180,
        });
      },
      budgetMs: 150_000,
      log: (event: Record<string, unknown>) => console.log(JSON.stringify({ fn: "agent-task-scheduler", ...event })),
    });
    return;
  }

  if (job.job_type === "user_task") {
    await processUserTask(job, ctx);
    return;
  }

  if (job.job_type === "mail_check") {
    await processMailCheck(job, ctx);
    return;
  }

  if (jobRoute(job.job_type) === "worker") {
    // A document summary: the worker opens the file, reads the pages the turn never saw, and
    // summarises with the chat lane's own model. Not run here, and not failed here either - a failed
    // row was the whole of 15 Dec 20:33's summary.
    const woken = await handJobToWorker(job, ctx, fetch);
    if (!woken) {
      console.error("A document summary job is queued and the worker could not be woken:", job.id);
    }
    return;
  }

  if (job.job_type !== "brain_task") {
    // No handler ran, so nothing was produced: the claim goes back rather than holding a job that
    // never started.
    await releaseAgentJobClaim(ctx.admin, { jobId: job.id, workerId: ctx.workerId });
    await finishAndSettle(ctx.admin, job, ctx.workerId, job.task_id ?? null, "failed", {
      errorCode: "unsupported_job_type",
      errorMessage: "No scheduled handler is registered for this job type.",
    });
    return;
  }

  const task = readBrainTaskPayload(job);
  if (!task) {
    await releaseAgentJobClaim(ctx.admin, { jobId: job.id, workerId: ctx.workerId });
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
        // A company part is written work, and the router has to be told so by the component that
        // actually dispatches it: the scheduler is the brain_task dispatcher, so the mark is set
        // here from the job's own payload rather than only in the worker.
        company_part: task.companyPart === true,
        internal_worker: true,
      }),
      signal: controller.signal,
    });

    if (leaseLost) {
      // This worker will not decide anything: the lease is gone and a newer worker owns the job. The
      // claim goes back so that worker can run it.
      await releaseAgentJobClaim(ctx.admin, { jobId: job.id, workerId: ctx.workerId });
      return;
    }
    const result = await response.json().catch(() => ({}));
    if (response.ok && result?.status === "cancelled") {
      await finishAndSettle(ctx.admin, job, ctx.workerId, task.taskId, "cancelled", {
        result: { task_id: task.taskId, response: typeof result.response === "string" ? result.response : "تم إيقاف المهمة بناءً على طلبك.", status: "cancelled" },
      });
      return;
    }
    if (!response.ok || typeof result?.response !== "string" || !result.response.trim()) {
      // The router answered with a failure, so nothing was generated. The claim goes back and the
      // bounded reclaim policy gets its retry; brain-router keeps its own idempotency key on the
      // job id, so a retry of a run that did happen still cannot produce a second answer.
      await releaseAgentJobClaim(ctx.admin, { jobId: job.id, workerId: ctx.workerId });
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
    // reclaim policy will retry the task and eventually mark it failed - which needs the claim back,
    // and the router's own key on the job id still stops a second answer if the first one landed.
    await releaseAgentJobClaim(ctx.admin, { jobId: job.id, workerId: ctx.workerId });
  } finally {
    clearInterval(heartbeat);
  }
}

async function processBatch(jobs: QueueJob[], ctx: RunContext): Promise<void> {
  await Promise.all(jobs.map((job) => processJob(job, ctx)));
  // Answers that were written but never pushed. A failed push used to be terminal, so the answer sat
  // in the conversation and the person never saw it; this is the one place that tries again, once per
  // tick, and it closes the refusals that can never succeed instead of retrying them forever.
  await retryUndeliveredAnswers(
    {
      client: ctx.admin,
      supabaseUrl: ctx.supabaseUrl,
      serviceRoleKey: ctx.serviceRoleKey,
      botToken: ctx.botToken,
      sessionForUser: async () => null,
      finish: async () => false,
      fetchImpl: fetch,
      log: (event: Record<string, unknown>) => console.log(JSON.stringify({ fn: "agent-task-scheduler", ...event })),
    },
    { limit: 5 },
  ).catch(() => undefined);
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

  // Mail watch: one job per account that has a rule due, carrying only the account. The check
  // itself reads the rules, so a rule edited between the tick and the claim is still honoured.
  const { data: mailAccounts, error: mailError } = await admin.rpc("suly_mail_rules_due", { p_limit: 5 });
  if (mailError) console.error("Mail watch due check failed:", mailError.code ?? "database_error");
  else if (Array.isArray(mailAccounts) && mailAccounts.length) {
    const bucket = Math.floor(Date.now() / 60000);
    for (const row of mailAccounts as Array<{ user_id?: unknown }>) {
      const userId = typeof row?.user_id === "string" ? row.user_id : "";
      if (!userId) continue;
      try {
        await enqueueAgentTask(admin, {
          userId,
          jobType: "mail_check",
          payload: { user_id: userId },
          idempotencyKey: `mail:${userId}:${bucket}`,
          priority: 1,
          maxAttempts: 2,
        });
      } catch (error) {
        console.warn("Mail check could not be queued:", (error as Error).message.slice(0, 120));
      }
    }
    console.info("Queued mail checks:", mailAccounts.length);
  }

  const workerId = `scheduled-brain-batch-${crypto.randomUUID()}`;
  const { data, error } = await admin.rpc("claim_agent_task_jobs", {
    p_worker_id: workerId,
    p_limit: 5,
    p_lease_seconds: 180,
    p_user_id: null,
  });
  if (error) return json({ error: "Could not claim queued tasks" }, 503);

  const jobs = (data ?? []) as QueueJob[];
  const settleCompanyTasks = async () => {
    try {
      const result = await settleOpenCompanyTasks(admin, 5);
      if (result.settled > 0) console.info("Company tasks settled:", result.settled, "still working:", result.stillWorking);
    } catch {
      console.error("Company settle pass failed");
    }
  };

  // The company's 8pm report rides on this scheduler because it is the only
  // clock the company lane has: no timer of its own, and it does nothing at all
  // outside the 20:00-20:29 window in his timezone. The day's claim inside
  // sendCompanyReport is what stops the next tick sending the same day again.
  const sendCompanyReports = async () => {
    const now = new Date();
    if (!reportWindowOpen(now)) return;
    const botToken = (Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "").trim() || null;
    try {
      const { data, error } = await admin.from("companies").select("id,user_id,roster").limit(200);
      if (error) {
        console.error("Company reports could not read the companies");
        return;
      }
      for (const row of (data ?? []) as Array<{ id: string; user_id: string; roster: Company }>) {
        const roster = row.roster;
        if (!roster?.id || !row.user_id) continue;
        const company: Company = row.id && row.id !== roster.id ? { ...roster, id: row.id } : roster;
        const day = cairoClock(now).day;
        // The cap line in the report is only worth printing if it is the number
        // the refusal uses, so the day's spend is read the same way here.
        const spend = spendState(company, await spentToday(admin, { userId: row.user_id, companyId: company.id, day }));
        const result = await sendCompanyReport(admin, {
          company,
          userId: row.user_id,
          now,
          // The day the report is built for is the day that was claimed, passed in
          // rather than read from a second clock.
          buildReport: async (day) => buildDailyReport(await readDaybook(admin, { company, userId: row.user_id, day }), { spend }),
          telegram: (input) => deliverMessage({ supabase: admin as unknown as TelegramDeliveryClient, botToken, fetchImpl: fetch }, input),
        });
        if (!result.sent) console.info("Company report not sent:", result.reason);
      }
    } catch (error) {
      console.error("Company report pass failed:", (error as Error).message.slice(0, 160));
    }
  };

  // The company's clock: every schedule whose time has come sends its order
  // through the same handler the page uses, so a scheduled send gets the cap,
  // the day book and the queue rather than a second path around them. A send the
  // cap refuses stops that schedule and records the refusal as the reason, which
  // is the one place a company can go quiet and say exactly why.
  const runCompanySchedules = async () => {
    const now = new Date();
    try {
      const due = await dueSchedules(admin, { now, limit: 25 });
      for (const { schedule, company } of due) {
        const at = now.toISOString();
        try {
          const result = await handleCompanyRequest({
            body: {
              action: "task",
              companyId: company.id,
              objective: schedule.objective,
              idempotencyKey: occurrenceKeyFor(schedule, at),
            },
            userId: schedule.userId,
            store: supabaseCompanyStore(admin, schedule.userId),
            // The parts are queued, so this runner is never reached; it exists
            // because the handler's inline path needs a writer.
            runDepartment: async () => ({ content: "", calls: 0, error: "scheduled_inline_unused" }),
            queueParts: (queued) => queueCompanyParts(admin, queued),
            writeDaybook: (entry) => writeDaybookOrder(admin, entry),
            spentToday: ({ userId: ownerId, company: target }) =>
              spentToday(admin, { userId: ownerId, companyId: target.id }),
            now: () => at,
          });
          if (result.status === 402) {
            await stopScheduleById(admin, {
              userId: schedule.userId,
              schedule,
              reason: String(result.body.error ?? "سقف الصرف خلص."),
              at,
            });
            console.info("Company schedule stopped by the cap:", schedule.id);
            continue;
          }
          const task = result.body.task as { id?: string } | undefined;
          if (task?.id) await recordScheduleRun(admin, { id: schedule.id, at, taskId: task.id });
        } catch (error) {
          console.error("Company schedule failed:", schedule.id, (error as Error).message.slice(0, 120));
        }
      }
    } catch (error) {
      console.error("Company schedule pass failed:", (error as Error).message.slice(0, 160));
    }
  };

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
    EdgeRuntime.waitUntil(settleCompanyTasks());
    EdgeRuntime.waitUntil(sendCompanyReports());
    EdgeRuntime.waitUntil(runCompanySchedules());
    return json({ accepted: true, claimed: 0, queued_tasks: Number(queuedTasks ?? 0), status: "idle" }, 200);
  }

  const ctx: RunContext = {
    supabaseUrl,
    serviceRoleKey,
    admin,
    workerId,
    sessions: createSessionProvider({ supabaseUrl, serviceRoleKey, fetchImpl: fetch }),
    botToken: (Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "").trim() || null,
  };

  EdgeRuntime.waitUntil((async () => {
    await processBatch(jobs, ctx);
    await reconcileTerminalBilling();
    await settleCompanyTasks();
    // Schedules do not wait for a quiet tick: a busy queue is exactly when the
    // window would otherwise be missed.
    await runCompanySchedules();
  })());
  return json({ accepted: true, claimed: jobs.length, queued_tasks: Number(queuedTasks ?? 0), status: "processing" }, 202);
});

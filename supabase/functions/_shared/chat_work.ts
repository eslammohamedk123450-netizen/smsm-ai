// supabase/functions/_shared/chat_work.ts
//
// The work a plain turn hands off.
//
// Plain chat answers in one call and carries no tools (plain_chat.ts, and
// docs/architecture/plain-chat-has-no-tools.md). So a plain turn cannot do work, and before this
// module the only way to get work done was to leave the path he talks on. He asked for the opposite
// on 15 Dec: talk to me while the work runs, and send me the result when it is done.
//
// The decision is the model's, never a word matcher - the matcher is what v397 deleted. The chat
// prompt carries one instruction: if, and only if, he asked for something that needs a tool, a
// search, a file or a connector, end the reply with one fenced work block carrying the objective.
// The reply he reads is the text around it; the block is the order.
//
// The block is a control payload, the same house pattern as the ```agent card the app renders
// (plumbing.ts): removed before a person reads it, on every surface, including while it streams.
//
// Nothing here writes the reply. The words are the model's; this module decides what to do with the
// order.
//
// It writes one line, and only one: the acknowledgement a person reads when the work is taken
// (CHAT_WORK_ACK). That line is not a reply and not a guess about the answer - it says the request
// was heard and the result will come. Asking a model for it produced «جاهزة، ابدأي لما تحبي.» on 17
// Dec: an answer to a question, after a silence, with nothing saying the request had been taken.

import { enqueueAgentTask, type AgentTaskJob } from "./agent_task_queue.ts";

/**
 * Who gets the handoff: a list of accounts, never a general switch.
 *
 * `S0LY_CHAT_WORK_USERS` holds comma-separated user ids, or `*` for every account. Absent or empty
 * means nobody, and that is the default: the feature reaches an account only after it has been
 * measured on a test account, and adding an id is the same edit as removing one.
 *
 * `S0LY_CHAT_WORK=off` is the hard kill and wins over the list, so an account already named can be
 * stopped with one word without touching the list.
 *
 * Same shape as STAGED_LOOP_USERS: a rollback is an env change, not a deploy.
 */
export function chatWorkEnabled(
  userId: string | null | undefined,
  input: { env?: (key: string) => string | undefined; isTest?: boolean } = {},
): boolean {
  const env = input.env ?? ((key: string) => Deno.env.get(key));
  // The kill switch comes first and wins over every other reason to open the door, including a test
  // conversation: a switch one kind of row can step around is not a switch.
  if (String(env("S0LY_CHAT_WORK") ?? "").trim().toLowerCase() === "off") return false;
  // A conversation flagged `is_test` is a test, not a person, so the door opens there without putting
  // a probe account on the list of real accounts. The flag is read from the conversation row by the
  // caller, never from the request body: a client cannot ask for it.
  if (input.isTest === true) return true;
  const list = String(env("S0LY_CHAT_WORK_USERS") ?? "").trim();
  if (!list) return false;
  if (list === "*") return true;
  const id = String(userId ?? "").trim().toLowerCase();
  if (!id) return false;
  return list.split(",").map((entry) => entry.trim().toLowerCase()).filter(Boolean).includes(id);
}

export const CHAT_WORK_JOB_TYPE = "chat_work";
/** Above every task: a person is waiting on this one. */
export const CHAT_WORK_PRIORITY = 10;
const FENCE = "```";
const TAG = "work";
const MAX_OBJECTIVE_CHARS = 2000;
const MAX_SAY_CHARS = 1200;

/** The order the model wrote in the block. */
export interface ChatWorkOrder {
  /** What to do, in the model's words. It is the request the worker runs. */
  objective: string;
  /** How long it told him it would take, when it said. Never invented by code. */
  expectedSeconds: number | null;
}

/**
 * Removes the work block from a reply as it streams, so no part of it is ever painted.
 *
 * A fence can be split across chunks and the tag arrives a few characters later, so the tail is held
 * back until the answer is known: at most three characters, which no reader can see.
 */
export function createWorkBlockFilter(): { push: (chunk: string) => string; flush: () => string } {
  let held = "";
  let inBlock = false;

  const step = (out: string[]): void => {
    for (;;) {
      if (inBlock) {
        const close = held.indexOf(FENCE);
        if (close < 0) {
          // Keep only what a closing fence could be split across.
          if (held.length > FENCE.length - 1) held = held.slice(held.length - (FENCE.length - 1));
          return;
        }
        held = held.slice(close + FENCE.length);
        inBlock = false;
        continue;
      }
      const open = held.indexOf(FENCE);
      if (open < 0) {
        if (held.length > FENCE.length - 1) {
          out.push(held.slice(0, held.length - (FENCE.length - 1)));
          held = held.slice(held.length - (FENCE.length - 1));
        }
        return;
      }
      if (open > 0) {
        out.push(held.slice(0, open));
        held = held.slice(open);
      }
      // held now starts with the fence. Wait until the tag is readable.
      if (held.length < FENCE.length + TAG.length) return;
      if (held.slice(FENCE.length, FENCE.length + TAG.length).toLowerCase() === TAG) {
        held = held.slice(FENCE.length + TAG.length);
        inBlock = true;
        continue;
      }
      // An ordinary code block, or a fence that is not ours: it stays in the answer.
      out.push(FENCE);
      held = held.slice(FENCE.length);
    }
  };

  return {
    push(chunk: string): string {
      if (!chunk) return "";
      held += chunk;
      const out: string[] = [];
      step(out);
      return out.join("");
    },
    flush(): string {
      const out: string[] = [];
      if (inBlock) {
        // A block that never closed: it is still ours, and it still must not be read.
        held = "";
        inBlock = false;
        return "";
      }
      out.push(held);
      held = "";
      return out.join("");
    },
  };
}

/**
 * The whole reply at once: the words he reads, and the order when there was one.
 *
 * Null means the reply carried no block at all. A block that is there but unreadable still comes
 * back - with `order: null` - because a fence and a raw JSON body must never be served to him just
 * because the model wrote it badly. An unreadable block opens no job and leaves him her words.
 */
export function readWorkBlock(reply: string): { text: string; order: ChatWorkOrder | null } | null {
  const raw = String(reply ?? "");
  if (!raw.toLowerCase().includes(FENCE + TAG)) return null;
  const filter = createWorkBlockFilter();
  const text = (filter.push(raw) + filter.flush()).replace(/\n{3,}/g, "\n\n").trim();
  const match = new RegExp(`${FENCE}\\s*${TAG}\\s*([\\s\\S]*?)(?:${FENCE}|$)`, "i").exec(raw);
  if (!match) return { text, order: null };
  return { text, order: parseWorkOrder(match[1]) };
}

/** The block's body, checked. A block we cannot read is not an order, and the reply is served whole. */
export function parseWorkOrder(body: string): ChatWorkOrder | null {
  const trimmed = String(body ?? "").trim();
  if (!trimmed) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(trimmed);
  } catch {
    return null;
  }
  const record = payload as Record<string, unknown> | null;
  if (!record || typeof record !== "object") return null;
  const objective = typeof record.objective === "string" ? record.objective.trim() : "";
  if (!objective || objective.length > MAX_OBJECTIVE_CHARS) return null;
  const raw = Number(record.expected_seconds);
  const expectedSeconds = Number.isFinite(raw) && raw > 0 && raw <= 900 ? Math.round(raw) : null;
  return { objective, expectedSeconds };
}

/**
 * What the chat prompt says about the block.
 *
 * Short, and it names the cases that are not work: a greeting, a question she can answer, a thanks,
 * and a follow-up the conversation already answers. A door that opens on every message is the thing
 * he called a filter, one layer down.
 */
export function workBlockInstruction(): string {
  return [
    "إذا طلب منك حاجة محتاجة شغل حقيقي - أداة، بحث في النت، ملف، صورة، تطبيق متوصل، تذكير، أو تنبيه - اكتب ردك",
    "العادي له الأول، وبعد آخر سطر فيه ضيف بلوك واحد بالشكل ده بالظبط ومفيش أي حاجة بعده:",
    "",
    "```work",
    '{"objective": "المطلوب بالتفصيل، بالإنجليزي أو بالعربي، زي ما هيتنفذ", "expected_seconds": 60}',
    "```",
    "",
    "البلوك ده بيتبعت للسيرفر ومش بيتعرض له. الرد اللي هو بيقراه هو اللي قبله.",
    "متحطش البلوك خالص لو: هو بيسلم عليك، أو بيسأل سؤال تقدر تجاوبه من الكلام اللي عندك، أو بيشكرك،",
    "أو بيكمل كلام اتقال في المحادثة. ساعتها ردك هو الرد، ومفيش بلوك.",
    "وفي الرد نفسه متقولش إنك عملت أو بعتّ أو خلّصت حاجة - الشغل لسه ما اتنفذش.",
  ].join("\n");
}

/** The queue key for one message: a retried turn can never open a second job. */
export function chatWorkIdempotencyKey(userMessageId: string): string {
  return `chat-work:${String(userMessageId ?? "").trim()}`;
}

const REQUEST_NAMESPACE = "7d9c1f2e-3b44-5a61-9c0d-2f5b8a41e6d3";

function uuidBytes(uuid: string): Uint8Array {
  const hex = uuid.replace(/-/g, "");
  const bytes = new Uint8Array(16);
  for (let index = 0; index < 16; index += 1) bytes[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  return bytes;
}

/** The answer's request id: the same job always writes the same row, so a retry cannot double-post. */
export async function chatWorkRequestId(jobId: string, kind: "answer" | "ack" = "answer"): Promise<string> {
  const space = uuidBytes(REQUEST_NAMESPACE);
  const nameBytes = new TextEncoder().encode(kind === "ack" ? `chat-work-ack:${jobId}` : `chat-work:${jobId}`);
  const input = new Uint8Array(space.length + nameBytes.length);
  input.set(space, 0);
  input.set(nameBytes, space.length);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-1", input));
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = [...hash.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** The only status that means work is happening now. Queued is a row waiting, not work running. */
export const RUNNING_STATUS = "running";

export interface InFlightRow {
  id: string;
  status: string;
  conversation_id: string | null;
  objective: string;
  started_at: string | null;
  created_at: string;
  attempt_count: number;
}

/**
 * What she knows is running, as prompt lines.
 *
 * A job in another conversation is named as running and never described: a result must not leak into
 * a topic that did not ask for it, and a running objective is just as private as a finished answer.
 */
export function inFlightLines(rows: InFlightRow[], conversationId: string | null, now: Date): string[] {
  if (!rows.length) return [];
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", minute: "2-digit", hour12: false });
  const lines: string[] = [];
  for (const row of rows) {
    // The status is the fact; the row's existence is not.
    //
    // Measured on site-chat v53, 16 Dec: a queued row with nothing running made this block tell her
    // «شغل شغال دلوقتي في المحادثة دي: search for the latest artificial intelligence news in Egypt بدأت
    // 07:30», and she said it to him - the model's own English search string, read back as work in
    // progress, while no step row was ever written. A row that is queued has not started, and a row that
    // cannot say it is running must not become "it is running": that is the prompt instructing a lie, and
    // the lie is the whole family of promises. So only a running row renders, and nothing renders when
    // the fact is missing.
    if (row.status !== RUNNING_STATUS) continue;
    if (row.conversation_id && conversationId && row.conversation_id === conversationId) {
      const startedAt = row.started_at ?? row.created_at;
      const started = new Date(startedAt);
      const minutes = Number.isFinite(started.getTime())
        ? Math.max(0, Math.round((now.getTime() - started.getTime()) / 60000))
        : null;
      const when = minutes === null ? "" : ` بدأت ${clock.format(started)} (من ${minutes} دقيقة)`;
      const attempt = row.attempt_count > 1 ? `، محاولة ${row.attempt_count}` : "";
      lines.push(`- شغل شغال دلوقتي في المحادثة دي: ${row.objective}${when}${attempt}.`);
    } else {
      lines.push("- فيه شغل شغال في محادثة تانية. قول له إنه لسه شغال، ومتقولش أي تفاصيل عنه هنا.");
    }
  }
  return lines;
}

/** The rule that goes with the lines, once, and only when something is running. */
export const IN_FLIGHT_RULE =
  "لو سألك عن الشغل اللي شغال، جاوبه من السطور اللي فوق بس. متقولش إنه خلص قبل ما يوصلك، ومتدّعيش إنك عملت حاجة.";

export interface ChatWorkClient {
  from: (table: string) => any;
  /** Present on a real client; a test double may omit it and then the turn claim is skipped. */
  rpc?: (fn: string, args: Record<string, unknown>) => any;
}

/** Jobs running or waiting for this account, newest first, bounded. */
export async function readInFlight(
  client: ChatWorkClient,
  input: { userId: string; limit?: number },
): Promise<InFlightRow[]> {
  try {
    const { data, error } = await client
      .from("agent_task_jobs")
      .select("id, status, payload, started_at, created_at, attempt_count")
      .eq("user_id", input.userId)
      .in("status", ["queued", "running"])
      .order("created_at", { ascending: false })
      .limit(input.limit ?? 5);
    if (error || !Array.isArray(data)) return [];
    return (data as Array<Record<string, unknown>>).map((row) => {
      const payload = (row.payload ?? {}) as Record<string, unknown>;
      return {
        id: String(row.id ?? ""),
        status: String(row.status ?? ""),
        conversation_id: typeof payload.conversation_id === "string" ? payload.conversation_id : null,
        objective: typeof payload.objective === "string" ? payload.objective : "شغل",
        started_at: typeof row.started_at === "string" ? row.started_at : null,
        created_at: String(row.created_at ?? new Date().toISOString()),
        attempt_count: Number(row.attempt_count ?? 1),
      };
    });
  } catch {
    return [];
  }
}

/** The block the chat prompt carries, or "" when nothing is running. */
export function inFlightBlock(rows: InFlightRow[], conversationId: string | null, now: Date): string {
  const lines = inFlightLines(rows, conversationId, now);
  if (!lines.length) return "";
  return [`الشغل اللي شغال دلوقتي (مكتوب عندك، متنساهوش):`, ...lines, IN_FLIGHT_RULE].join("\n");
}

export interface HandOffDeps {
  /** The service-role client the queue is written with. */
  client: ChatWorkClient;
  /** Wakes the worker so the job starts now instead of at the next tick. */
  wake: (jobId: string) => Promise<boolean>;
  log?: (event: Record<string, unknown>) => void;
}

export interface HandOffInput {
  /**
   * Whether this call writes the acknowledgement.
   *
   * False when the turn itself already served the line as its reply: a handoff turn's message is the
   * acknowledgement, so the row the turn stored is the row the person reads. Writing a second one
   * here would put the same sentence in the conversation twice.
   */
  acknowledge?: boolean;
  userId: string;
  conversationId: string | null;
  userMessageId: string | null;
  channel: string | null;
  order: ChatWorkOrder;
  now?: Date;
}

export interface HandOffOutcome {
  enqueued: boolean;
  jobId?: string;
  reason?: string;
  /** Whether the person was told the work had started. */
  acknowledged?: boolean;
}

/**
 * What a person reads the moment the work is taken: written by this module, never by a model.
 *
 * Measured 17 Dec: a turn handed off work and wrote nothing. The only message the person got was
 * «جاهزة، ابدأي لما تحبي.» - an answer to a question, arriving after a silence, with nothing saying
 * the request had been heard. Asking the model for the line is what produced that sentence, so the
 * line is written here, once, at the handoff.
 *
 * No time is promised. «دقيقة» and «شوية» are estimates nobody measured, and an estimate a person
 * waits on turns into a broken promise; the job speaks for itself when it ends.
 */
export const CHAT_WORK_ACK = "ماشي، بشتغل عليها وهبعتلك أول ما تخلص.";

/** How long after one acknowledgement a second handoff stays quiet. */
const ACK_REPEAT_WINDOW_MS = 10 * 60 * 1000;

/**
 * Whether this conversation was already told work had started.
 *
 * Three messages in a row open three jobs, and three acknowledgements read as a machine answering
 * each one. The person asked for work once and is waiting; the last thing he was told is that it is
 * running, so a second line says nothing new.
 */
export async function chatWorkAckAlreadySpoken(
  client: ChatWorkClient,
  input: { userId: string; conversationId: string; now: Date },
): Promise<boolean> {
  try {
    const since = new Date(input.now.getTime() - ACK_REPEAT_WINDOW_MS).toISOString();
    const { data } = await client
      .from("suly_messages")
      .select("content, created_at")
      .eq("conversation_id", input.conversationId)
      .eq("user_id", input.userId)
      .eq("role", "assistant")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    return String((data as { content?: unknown } | null)?.content ?? "").trim() === CHAT_WORK_ACK;
  } catch {
    // A read that fails is not a reason to stay silent: the worst case is one repeated line.
    return false;
  }
}

/**
 * Opens the job and wakes the worker.
 *
 * It never throws: the reply he already read is not going to be taken back because the queue was
 * unavailable. A failure leaves no row behind, records the cause, and the turn still ends with her
 * words - a ghost job that never delivers is worse than no job, because he waits for something that
 * will never come.
 */
export async function handOffWork(deps: HandOffDeps, input: HandOffInput): Promise<HandOffOutcome> {
  const log = deps.log ?? ((event: Record<string, unknown>) => console.log(JSON.stringify({ fn: "chat_work", ...event })));
  if (!input.order.objective.trim()) return { enqueued: false, reason: "empty_objective" };
  let job: AgentTaskJob;
  try {
    job = await enqueueAgentTask(deps.client as never, {
      userId: input.userId,
      jobType: CHAT_WORK_JOB_TYPE,
      priority: CHAT_WORK_PRIORITY,
      idempotencyKey: chatWorkIdempotencyKey(input.userMessageId ?? crypto.randomUUID()),
      payload: {
        conversation_id: input.conversationId,
        user_message_id: input.userMessageId,
        channel: input.channel,
        objective: input.order.objective,
        expected_seconds: input.order.expectedSeconds,
        requested_at: (input.now ?? new Date()).toISOString(),
      },
    });
  } catch (error) {
    log({ event: "enqueue_failed", reason: String((error as Error)?.message ?? error).slice(0, 200) });
    return { enqueued: false, reason: "enqueue_failed" };
  }
  let woke = false;
  // The acknowledgement is written here, before the worker is woken, so it cannot arrive after the
  // answer it was meant to introduce. It is its own row, with its own request id: the job's answer is
  // keyed on `chat-work:<job>`, and a job that finds a row under that id treats the answer as already
  // written. Two ids, two rows, one per job each.
  let acknowledged = false;
  const now = input.now ?? new Date();
  if (input.conversationId && input.acknowledge !== false) {
    try {
      if (!(await chatWorkAckAlreadySpoken(deps.client, { userId: input.userId, conversationId: input.conversationId, now }))) {
        const ack = await insertAssistantOnce(deps.client, {
          userId: input.userId,
          conversationId: input.conversationId,
          jobId: job.id,
          text: CHAT_WORK_ACK,
          kind: "ack",
        });
        acknowledged = ack.written;
      }
    } catch {
      acknowledged = false;
    }
  }
  try {
    woke = await deps.wake(job.id);
  } catch {
    woke = false;
  }
  if (!woke) {
    // The per-minute scheduler tick claims it either way: a failed wake costs latency, not the work.
    log({ event: "wake_failed", job_id: job.id });
  }
  return { enqueued: true, jobId: job.id, reason: woke ? undefined : "wake_failed", acknowledged };
}

/**
 * The one assistant message, written once per job.
 *
 * The request id is derived from the job, and `suly_messages.request_id` is unique, so a reclaimed
 * job that runs the turn again writes no second row. The row is an ordinary assistant message in the
 * conversation he asked in - nothing downstream needs a special reader.
 */
export async function insertAssistantOnce(
  client: ChatWorkClient,
  input: { userId: string; conversationId: string; jobId: string; text: string; kind?: "answer" | "ack" },
): Promise<{ written: boolean; messageId: string | null; requestId: string }> {
  const requestId = await chatWorkRequestId(input.jobId, input.kind ?? "answer");
  const body = String(input.text ?? "").trim();
  if (!input.conversationId || !body) return { written: false, messageId: null, requestId };
  try {
    const { data, error } = await client
      .from("suly_messages")
      .upsert({
        request_id: requestId,
        conversation_id: input.conversationId,
        user_id: input.userId,
        model_id: null,
        role: "assistant",
        content: body,
        tokens_used: Math.ceil(body.length / 4),
        // The job that produced this row. Without it the row is indistinguishable from a turn, and
        // "did a job deliver this, and which one" is unanswerable from the conversation alone.
        job_id: input.jobId,
      }, { onConflict: "request_id", ignoreDuplicates: true })
      .select("id")
      .maybeSingle();
    if (!error && typeof data?.id === "string") return { written: true, messageId: data.id, requestId };
    const existing = await client
      .from("suly_messages")
      .select("id")
      .eq("request_id", requestId)
      .eq("user_id", input.userId)
      .maybeSingle();
    const id = (existing?.data as { id?: unknown } | null)?.id;
    return { written: false, messageId: typeof id === "string" ? id : null, requestId };
  } catch {
    return { written: false, messageId: null, requestId };
  }
}

/**
 * Claims the push for this job, once.
 *
 * The queue already guarantees one running job per account per lane, so two workers never hold the
 * same job at the same time; this claim exists for the reclaimed job, whose answer row is already
 * written and whose message he may already have. Written before the send and released if the send
 * fails, so a failed push is retried and a delivered one is not repeated.
 */
/**
 * The delivery claim for a turn, not for a job.
 *
 * Two jobs opened for one ask on 15 Dec (20:46 with his words, 20:49 «ها») and both ran to a
 * delivery, because the claim was keyed on the job. The turn is the thing a person asked once, so
 * the claim is taken on `conversation:user_message_id` under a lock scoped to that turn: the first
 * job wins, and a second one learns the winner's id and finishes `duplicate`.
 */
export async function claimTurnDelivery(
  client: ChatWorkClient,
  input: { turnKey: string; jobId: string },
): Promise<{ claimed: boolean; ownerJobId: string | null }> {
  try {
    if (typeof client.rpc !== "function") return { claimed: true, ownerJobId: null };
    const { data, error } = await client.rpc("suly_claim_turn_delivery", {
      p_turn_key: input.turnKey,
      p_job_id: input.jobId,
    });
    if (error) return { claimed: true, ownerJobId: null };
    const owner = typeof data === "string" ? data : null;
    if (!owner) return { claimed: false, ownerJobId: null };
    return { claimed: owner === input.jobId, ownerJobId: owner };
  } catch {
    // A claim that cannot be read is not permission to speak twice.
    return { claimed: false, ownerJobId: null };
  }
}

export async function claimDelivery(client: ChatWorkClient, jobId: string): Promise<boolean> {
  try {
    const { data } = await client.from("agent_task_jobs").select("payload").eq("id", jobId).maybeSingle();
    const payload = ((data as { payload?: Record<string, unknown> } | null)?.payload ?? {}) as Record<string, unknown>;
    if (typeof payload.delivered_at === "string" && payload.delivered_at) return false;
    const next = { ...payload, delivered_at: new Date().toISOString() };
    const { error } = await client.from("agent_task_jobs").update({ payload: next }).eq("id", jobId);
    return !error;
  } catch {
    return false;
  }
}

/** A push that did not go out is not a delivery: let the next attempt try again. */
export async function releaseDelivery(client: ChatWorkClient, jobId: string): Promise<void> {
  try {
    const { data } = await client.from("agent_task_jobs").select("payload").eq("id", jobId).maybeSingle();
    const payload = ((data as { payload?: Record<string, unknown> } | null)?.payload ?? {}) as Record<string, unknown>;
    const next = { ...payload };
    delete next.delivered_at;
    await client.from("agent_task_jobs").update({ payload: next }).eq("id", jobId);
  } catch {
    // Releasing is best effort; the answer row is already the durable copy.
  }
}

export interface DeliverDeps {
  client: ChatWorkClient;
  /** The channel push. Absent means the row is the delivery, and the app shows it on next load. */
  send?: (input: { userId: string; text: string }) => Promise<{ delivered: boolean; reason?: string; detail?: string }>;
  log?: (event: Record<string, unknown>) => void;
}

/**
 * A refusal that will never succeed, so it is not retried.
 *
 * Telegram answers 403 when the person blocked the bot and 400 when the chat is gone. Asking again on
 * every tick forever would be a loop that cannot win, so the row is closed with its reason instead.
 * Everything else - not linked yet, a rate limit, a transport failure - is retried, because it can
 * start working.
 */
export function permanentDeliveryFailure(reason: string | null | undefined, detail: string | null | undefined): boolean {
  if (String(reason ?? "") !== "rejected") return false;
  return /telegram_(400|403)\b/.test(String(detail ?? ""));
}

/** Writes the answer into the conversation he asked in, then pushes it once. */
export async function deliverWorkAnswer(
  deps: DeliverDeps,
  input: {
    userId: string;
    conversationId: string | null;
    jobId: string;
    text: string;
    /** `conversation:user_message_id`. When present the claim is taken on the turn, not the job. */
    turnKey?: string | null;
  },
): Promise<{ delivered: boolean; reason?: string; detail?: string; messageId?: string | null; ownerJobId?: string | null }> {
  const log = deps.log ?? ((event: Record<string, unknown>) => console.log(JSON.stringify({ fn: "chat_work", ...event })));
  const body = String(input.text ?? "").trim();
  if (!body) return { delivered: false, reason: "empty_answer" };
  if (!input.conversationId) return { delivered: false, reason: "no_conversation" };
  const turnKey = String(input.turnKey ?? "").trim();
  if (turnKey) {
    const claim = await claimTurnDelivery(deps.client, { turnKey, jobId: input.jobId });
    if (!claim.claimed) {
      log({ event: "turn_already_delivered", job_id: input.jobId, delivered_by_job_id: claim.ownerJobId });
      return { delivered: false, reason: "duplicate", ownerJobId: claim.ownerJobId };
    }
  }
  const written = await insertAssistantOnce(deps.client, {
    userId: input.userId,
    conversationId: input.conversationId,
    jobId: input.jobId,
    text: body,
  });
  if (!written.messageId) log({ event: "answer_not_stored", job_id: input.jobId });
  if (!deps.send) return { delivered: true, reason: "row_only", messageId: written.messageId };
  if (!(await claimDelivery(deps.client, input.jobId))) return { delivered: true, reason: "already_pushed", messageId: written.messageId };
  const sent = await deps.send({ userId: input.userId, text: body });
  if (!sent.delivered) {
    // The mark comes back so a retry can push; the reason and the channel's own words go with it, so
    // the row can answer "why" without anyone reading a log.
    await releaseDelivery(deps.client, input.jobId);
    return { delivered: false, reason: sent.reason ?? "push_failed", detail: sent.detail, messageId: written.messageId };
  }
  return { delivered: true, messageId: written.messageId };
}

/**
 * What he reads when the work did not finish.
 *
 * It is the sentence the router already uses for a turn that did not complete
 * (turn_failure.ts, agent_incomplete): it says the work did not finish, names no step, no code and no
 * one to blame, and stops. No new line is written for this path, and the retry question that used to
 * be on the end of it is gone from there too - one rule, not one file at a time.
 */
export function workFailureText(): string {
  return "الطلب ما اكتملش، فمش هديك جواب ناقص.";
}

export interface WakeDeps {
  supabaseUrl: string;
  /** The person's own session: the worker claims only work that belongs to the account it was woken by. */
  userJwt: string;
  /** Required: a wake that falls through to the global fetch cannot be tested without the network. */
  fetchImpl: typeof fetch;
}

/** Wakes the worker for the job that was just opened. False means the tick will carry it instead. */
export async function wakeChatWorker(deps: WakeDeps): Promise<boolean> {
  // Checked before the try: the catch below turns a failed wake into "the tick will carry it", which
  // is right for a network error and wrong for a caller that never said how to reach the worker.
  if (typeof deps.fetchImpl !== "function") {
    throw new Error("wakeChatWorker needs an injected fetchImpl: a wake must never read over the live network");
  }
  try {
    const response = await deps.fetchImpl(`${deps.supabaseUrl}/functions/v1/agent-task-worker`, {
      method: "POST",
      headers: { Authorization: `Bearer ${deps.userJwt}`, "Content-Type": "application/json" },
      body: JSON.stringify({ scope: "chat_work" }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

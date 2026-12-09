// Time skills: reminders that are actually scheduled, and an honest read of what happened to them.
//
// A reminder is not a memory of a reminder. It is a row in the durable queue this platform already
// runs (pg_cron → agent-task-scheduler), placed at the time he named, so the existing scheduler
// fires it. Nothing here builds a second scheduler, and nothing here claims a reminder is set until
// the queue has taken it: the insert is the proof, and a failed insert is reported as a failure.
//
// The second skill is the other half of the same honesty. When he asks what happened to a reminder
// that never arrived, the answer comes from the job rows - pending, fired, or failed with the
// scheduler's own reason - not from what the agent remembers saying.

import { enqueueAgentTask } from "../../../_shared/agent_task_queue.ts";
import { fail, str, type SkillContext, type SkillResult, type SkillSpec } from "../types.ts";

/** Cairo is the clock every reminder is written in. Fixed offset is wrong half the year, so the
 *  zone is resolved by the runtime, not by adding hours. */
export const CAIRO = "Africa/Cairo";

const MAX_AHEAD_MS = 366 * 24 * 60 * 60 * 1000;
const MIN_AHEAD_MS = 30 * 1000;

/** The offset Cairo was on at that instant, in minutes, from the zone database. */
function cairoOffsetMinutes(at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: CAIRO,
    timeZoneName: "longOffset",
  }).formatToParts(at);
  const name = parts.find((part) => part.type === "timeZoneName")?.value ?? "GMT+02:00";
  const match = /GMT([+-])(\d{2}):?(\d{2})?/.exec(name);
  if (!match) return 120;
  const sign = match[1] === "-" ? -1 : 1;
  return sign * (Number(match[2]) * 60 + Number(match[3] ?? 0));
}

/** What he reads for a time, in Cairo, the way he says it. */
export function cairoWords(at: Date): string {
  const text = new Intl.DateTimeFormat("ar-EG", {
    timeZone: CAIRO,
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(at);
  return text;
}

export type ReminderCheck =
  | { ok: true; at: Date }
  | { ok: false; reason: "missing" | "unparseable" | "past" | "too_soon" | "too_far"; words: string };

/**
 * The time the planner handed over, checked. The planner is told to write an absolute ISO time with
 * an offset; anything else - "بكرة الصبح", a date with no zone, a time already gone - is refused in
 * words rather than guessed, because a reminder on the wrong day is worse than a question.
 */
export function checkReminderTime(raw: unknown, now: Date = new Date()): ReminderCheck {
  const value = String(raw ?? "").trim();
  if (!value) {
    return { ok: false, reason: "missing", words: "مفيش وقت للتذكير. قولي الساعة كام وأنبهك." };
  }
  // An ISO timestamp with an explicit offset only: no zone means the server's zone, not his.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    return {
      ok: false,
      reason: "unparseable",
      words: "الوقت اللي وصلني مش وقت محدد بالتايم زون بتاعه، فمش هخمّنه. قولي التاريخ والساعة بتوقيت القاهرة.",
    };
  }
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) {
    return { ok: false, reason: "unparseable", words: "الوقت اللي وصلني مش وقت صحيح." };
  }
  const delta = at.getTime() - now.getTime();
  if (delta < 0) {
    return { ok: false, reason: "past", words: `الوقت ده فات خلاص (${cairoWords(at)}). قولي وقت جاي.` };
  }
  if (delta < MIN_AHEAD_MS) {
    return { ok: false, reason: "too_soon", words: "الوقت ده قريب جداً، مش هلحق أثبته. قولي وقت بعده دقيقة على الأقل." };
  }
  if (delta > MAX_AHEAD_MS) {
    return { ok: false, reason: "too_far", words: "الوقت ده بعيد أكتر من سنة، مش هقدر أثبته." };
  }
  return { ok: true, at };
}

export interface ReminderRow {
  id: string;
  text: string;
  at: string;
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  error?: string;
}

/** The queue row a reminder becomes. `reminder` is its own job type so the scheduler never runs a
 *  model for it: a reminder that fires is a delivery, not a task. */
export function reminderJobInput(userId: string, text: string, at: Date): {
  userId: string;
  jobType: "reminder";
  availableAt: string;
  payload: Record<string, unknown>;
  idempotencyKey: string;
} {
  const body = text.trim().slice(0, 500);
  return {
    userId,
    jobType: "reminder",
    availableAt: at.toISOString(),
    payload: { user_id: userId, text: body, at: at.toISOString(), zone: CAIRO },
    // One reminder per user, text and minute: a retried turn cannot set the same reminder twice.
    idempotencyKey: `reminder:${userId}:${at.toISOString().slice(0, 16)}:${body.slice(0, 80)}`,
  };
}

/**
 * The scheduler's own error codes, in words a person can read. A code that reaches the screen
 * ("reminder_empty") is a slug in a human sentence, and the person is told what happened instead
 * of what the machine called it. An unknown code still says something true and never the code.
 */
const REMINDER_TROUBLE_WORDS: Record<string, string> = {
  reminder_empty: "النص اللي طلبته كان فاضي",
  reminder_bad_time: "الوقت اللي اتحدد كان مش مفهوم",
  reminder_user_mismatch: "التذكير ماكانش مربوط بحسابك",
  unsupported_job_type: "الطابور مالقاش اللي يشغّل التذكير",
};

/** What the person reads when a reminder did not arrive, built from the row and nothing else. */
export function reminderTrouble(row: ReminderRow): string {
  const when = cairoWords(new Date(row.at));
  if (row.status === "failed") {
    const why = REMINDER_TROUBLE_WORDS[String(row.error ?? "")] ?? "حصلت مشكلة عندنا واحنا بنبعته";
    return `التذكير اللي كان ${when} ما اتبعتش. السبب من عندنا: ${why}. تحب أثبته تاني؟`;
  }
  if (row.status === "queued" || row.status === "running") {
    return `التذكير اللي ${when} لسه في الطابور وما اتبعتش.`;
  }
  return `التذكير اللي ${when} اتبعت.`;
}

export const TIME_SKILLS: SkillSpec[] = [
  {
    id: "time.remind",
    title: "تذكير",
    family: "time",
    description:
      "يثبّت تذكيراً في وقته بالظبط وينبّه المستخدم فيه. استخدمها عندما يطلب المستخدم أن تفكّره بحاجة في وقت محدد. محتاجة وقتاً مطلقاً بتوقيت القاهرة.",
    runner: "llm",
    effect: "read",
    props: {
      text: str("الحاجة اللي المفروض يفكرها، بجملة واحدة كما قالها"),
      at: str("الوقت المطلق بصيغة ISO مع التايم زون، مثل 2026-12-11T09:00:00+02:00"),
    },
    required: ["text", "at"],
    priceKey: "remind",
    source: "supabase/functions/agent-task-scheduler + _shared/agent_task_queue.ts#enqueueAgentTask",
    status: "ported",
    notes: "Fires through the existing pg_cron → agent-task-scheduler queue as its own job type.",
    run: async (input, ctx: SkillContext): Promise<SkillResult> => {
      const text = String(input.text ?? "").trim();
      if (!text) return fail("مفيش نص للتذكير. قولي المفروض أفكّرك بإيه.", "no_text");
      if (!ctx.supabase) return fail("مفيش اتصال بقاعدة البيانات، فالتذكير ما اتثبتش.", "no_store");
      if (!ctx.userId) return fail("مش عارف التذكير ده لمين، فما اتثبتش.", "no_user");

      const checked = checkReminderTime(input.at, ctx.now ? ctx.now() : new Date());
      if (!checked.ok) return fail(checked.words, checked.reason);

      try {
        const job = await enqueueAgentTask(ctx.supabase, reminderJobInput(ctx.userId, text, checked.at));
        return {
          ok: true,
          text: `التذكير اتثبت: ${cairoWords(checked.at)}. هينبهك في وقته.`,
          data: { job_id: job.id, at: checked.at.toISOString(), status: job.status },
        };
      } catch (error) {
        // A reminder that was not stored is not a reminder. Never the other way round.
        const reason = error instanceof Error ? error.message.slice(0, 200) : "enqueue_failed";
        return fail(`التذكير ما اتثبتش: ${reason}. مش هقول إنه اتثبت وهو مش متثبت.`, "enqueue_failed");
      }
    },
  },
  {
    id: "time.reminders",
    title: "تذكيراتي",
    family: "time",
    description:
      "يقرأ التذكيرات المثبتة وحالتها: اللي لسه جاي، واللي اتبعت، واللي فشل وليه. استخدمها عندما يسأل المستخدم عن تذكير أو يقول إنه ما وصلهوش.",
    runner: "llm",
    effect: "read",
    props: { status: str("الحالة المطلوبة: الكل أو جاي أو فشل (اختياري)") },
    required: [],
    priceKey: "reminders",
    source: "supabase/functions/agent-task-scheduler + agent_task_jobs",
    status: "ported",
    run: async (input, ctx: SkillContext): Promise<SkillResult> => {
      if (!ctx.supabase) return fail("مفيش اتصال بقاعدة البيانات، فمش قادر أقرأ التذكيرات.", "no_store");
      if (!ctx.userId) return fail("مش عارف أقرأ تذكيرات مين.", "no_user");
      const wanted = String(input.status ?? "").trim();
      let query = ctx.supabase
        .from("agent_task_jobs")
        .select("id, status, available_at, result, error_message, payload")
        .eq("user_id", ctx.userId)
        .eq("job_type", "reminder")
        .order("available_at", { ascending: true })
        .limit(20);
      if (wanted === "failed") query = query.eq("status", "failed");
      if (wanted === "queued") query = query.in("status", ["queued", "running"]);
      const { data, error } = await query;
      if (error) return fail(`مش قادر أقرأ التذكيرات (${error.message ?? "database_error"}).`, "read_failed");

      const rows: ReminderRow[] = (Array.isArray(data) ? data : []).map((row: Record<string, unknown>) => {
        const payload = (row.payload && typeof row.payload === "object" ? row.payload : {}) as Record<string, unknown>;
        return {
          id: String(row.id ?? ""),
          text: String(payload.text ?? ""),
          at: String(payload.at ?? row.available_at ?? ""),
          status: String(row.status ?? "queued") as ReminderRow["status"],
          error: row.error_message ? String(row.error_message) : undefined,
        };
      });
      if (rows.length === 0) return { ok: true, text: "مفيش تذكيرات متثبتة." };
      const lines = rows.map((row) =>
        row.status === "completed"
          ? `- ${cairoWords(new Date(row.at))}: ${row.text} (اتبعت)`
          : row.status === "failed"
          ? `- ${cairoWords(new Date(row.at))}: ${row.text} (فشل: ${row.error ?? "من غير سبب"})`
          : `- ${cairoWords(new Date(row.at))}: ${row.text} (مستني)`
      );
      return { ok: true, text: lines.join("\n"), data: { count: rows.length } };
    },
  },
];

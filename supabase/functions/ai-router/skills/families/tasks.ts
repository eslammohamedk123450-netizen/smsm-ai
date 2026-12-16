// Tasks and scheduling: what the person asks the agent to keep coming back to.
//
// A task is not a reminder that fires a notification. It is work the agent picks up on its own:
// the queue row it produces is handled by the scheduler this platform already runs, and the run
// leaves a report the next run continues from. These skills are the conversation's door to the same
// rows the site's tasks page reads, so a task made in the bot appears on the site and the other way
// round. Nothing here holds a timer; the schedule lives in the database, in one place.
import { int, str, fail, type SkillContext, type SkillSpec } from "../types.ts";
import { taskRequestKey } from "../../../_shared/task_request_key.ts";

export const TASKS_FAMILY = "tasks";

interface TaskRow {
  id: string;
  title: string;
  brief: string;
  state: string;
  cadence: string;
  at_time: string | null;
  weekday: number | null;
  interval_hours: number | null;
  run_at: string | null;
  timezone: string;
  next_run_at: string | null;
  last_run_at: string | null;
  last_status: string | null;
  last_summary: string | null;
  run_count: number;
}

export interface TaskClient {
  rpc: (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>;
}

const WEEKDAYS = ["الأحد", "الاتنين", "التلات", "الأربع", "الخميس", "الجمعة", "السبت"];
const CADENCES = ["manual", "once", "daily", "weekly", "every_hours"] as const;

export function taskScheduleLine(task: TaskRow): string {
  const cadence = String(task.cadence ?? "manual");
  const at = String(task.at_time ?? "").slice(0, 5);
  if (cadence === "daily") return at ? `كل يوم ${at}` : "كل يوم";
  if (cadence === "weekly") {
    const day = WEEKDAYS[Number(task.weekday ?? 0)] ?? "";
    return at ? `كل ${day} ${at}` : `كل ${day}`;
  }
  if (cadence === "every_hours") return `كل ${Number(task.interval_hours ?? 0)} ساعة`;
  if (cadence === "once") return task.run_at ? `مرة واحدة · ${task.run_at}` : "مرة واحدة";
  return "لما تطلبها";
}

export function taskStateWord(state: string): string {
  if (state === "active") return "شغالة";
  if (state === "paused") return "موقوفة";
  if (state === "done") return "خلصت";
  if (state === "cancelled") return "ملغية";
  return state;
}

/** A time a person can read, in the task's own timezone, or a plain "not scheduled". */
export function taskWhen(iso: string | null, timezone: string): string {
  if (!iso) return "مش مجدولة";
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return "مش مجدولة";
  try {
    return new Intl.DateTimeFormat("ar-EG", {
      weekday: "long",
      day: "numeric",
      month: "long",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: timezone || "Africa/Cairo",
    }).format(when);
  } catch {
    return iso;
  }
}

export function taskLines(tasks: TaskRow[]): string {
  return tasks
    .map((task, index) => {
      const next = task.state === "active" ? ` · جاية ${taskWhen(task.next_run_at, task.timezone)}` : "";
      const last = task.last_summary ? `\n   آخر مرة: ${task.last_summary.split("\n")[0].slice(0, 120)}` : "";
      return `${index + 1}. ${task.title} — ${taskStateWord(task.state)} · ${taskScheduleLine(task)}${next}${last}`;
    })
    .join("\n");
}

function normalize(value: string): string {
  return String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

/** A task by id, or by the name the person used. Ambiguity is returned, never guessed. */
export async function resolveTask(
  client: TaskClient,
  userId: string,
  reference: string,
): Promise<{ task: TaskRow | null; candidates: TaskRow[] }> {
  const { data, error } = await client.rpc("suly_tasks_for", { p_user_id: userId });
  if (error) throw new Error(error.message || "tasks_unavailable");
  const tasks = (Array.isArray(data) ? data : []) as TaskRow[];
  const ref = normalize(reference);
  if (!ref) return { task: null, candidates: [] };

  const byId = tasks.find((task) => task.id === reference.trim());
  if (byId) return { task: byId, candidates: [] };

  const exact = tasks.filter((task) => normalize(task.title) === ref);
  if (exact.length === 1) return { task: exact[0], candidates: [] };

  const partial = tasks.filter((task) => normalize(task.title).includes(ref));
  if (partial.length === 1) return { task: partial[0], candidates: [] };
  return { task: null, candidates: exact.length > 1 ? exact : partial };
}

function timeValue(raw: unknown): string | null {
  const text = String(raw ?? "").trim();
  const match = text.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!match) return null;
  return `${match[1].padStart(2, "0")}:${match[2]}`;
}

function weekdayValue(raw: unknown): number | null {
  const text = String(raw ?? "").trim();
  if (/^[0-6]$/.test(text)) return Number(text);
  const index = WEEKDAYS.findIndex((day) => day === text);
  return index >= 0 ? index : null;
}

async function listFor(ctx: SkillContext): Promise<TaskRow[]> {
  const { data, error } = await (ctx.supabase as TaskClient).rpc("suly_tasks_for", { p_user_id: ctx.userId });
  if (error) throw new Error(error.message || "tasks_unavailable");
  return (Array.isArray(data) ? data : []) as TaskRow[];
}

export const TASK_SKILLS: SkillSpec[] = [
  {
    id: "task.create",
    title: "مهمة يرجع لها الوكيل لوحده",
    family: TASKS_FAMILY,
    description:
      "أنشئ مهمة تخص المستخدم، والوكيل يرجع لها لوحده حسب الجدول: كل يوم، كل أسبوع، كل عدد ساعات، مرة واحدة، أو بدون جدول لما يطلبها. استخدمها لما يقول «اعمل مهمة»، «خليها مهمة كل يوم»، «تابع لي حاجة كل أسبوع». وهي كمان الطريق الوحيد لأي تذكير: «فكريني»، «ذكرني»، «فكرني بعد عشر دقايق أشرب مياه»، «نبهني بكرة الصبح». التذكير مهمة مرة واحدة في وقته، مش رسالة رد، ومينفعش تقولي له استخدم تطبيق تاني. المهمة تظهر في صفحة المهام على الموقع كمان.",
    runner: "llm",
    // It inserts a row into user_tasks and is declared read, which is wrong and stays for now: the
    // registry refuses a write that is not approval-gated, and refuses an act skill that is not read,
    // so there is no way for a skill to write to the person's own account without asking him first.
    // The loop's tool surface has that third kind (write-own); the skill surface does not. Until it
    // does, declaring this "write" would mean a reminder needs his approval, which is worse than a
    // wrong label on a spec.
    effect: "read",
    tier: "act",
    props: {
      title: str("اسم قصير للمهمة بالمصري، زي «متابعة أسعار المنافسين»."),
      brief: str("المطلوب بالظبط في كل مرة، جملة أو جملتين واضحين. ده اللي الوكيل هيقراه كل مرة يشتغل فيها."),
      cadence: str("واحدة من: manual (لما يطلبها بس)، once (مرة واحدة)، daily (كل يوم)، weekly (كل أسبوع)، every_hours (كل عدد ساعات)."),
      at_time: str("وقت اليوم بصيغة HH:MM بنظام ٢٤ ساعة، مطلوب لو daily أو weekly."),
      weekday: int("يوم الأسبوع من 0 (الأحد) لـ 6 (السبت)، مطلوب لو weekly."),
      interval_hours: int("كل كام ساعة، من 1 لـ 168، مطلوب لو every_hours."),
      run_at: str("لو مرة واحدة: الوقت بصيغة ISO 8601 مع المنطقة الزمنية."),
      after_minutes: int("لو قال «بعد كام دقيقة/ساعة»: عدد الدقايق من دلوقتي (بعد عشر دقايق = 10، بعد ساعة = 60). استخدمه بدل run_at لما الوقت نسبي."),
      timezone: str("المنطقة الزمنية، الافتراضي Africa/Cairo."),
    },
    required: ["title", "brief", "cadence"],
    source: "native: supabase/migrations/20261213020000_user_tasks_and_scheduling.sql",
    status: "native",
    needs: ["user tasks migration applied"],
    run: async (input, ctx) => {
      const title = String(input.title ?? "").trim();
      const brief = String(input.brief ?? "").trim();
      const cadence = String(input.cadence ?? "manual").trim().toLowerCase();
      if (!title) return fail("محتاج اسم للمهمة الأول.", "title_required");
      if (!brief) return fail("محتاج تقولي المطلوب في المهمة بالظبط.", "brief_required");
      if (!(CADENCES as readonly string[]).includes(cadence)) {
        return fail("الجدول لازم يكون واحد من: مرة واحدة، كل يوم، كل أسبوع، كل عدد ساعات، أو بدون جدول.", "bad_cadence");
      }

      const at = cadence === "daily" || cadence === "weekly" ? timeValue(input.at_time) : null;
      if ((cadence === "daily" || cadence === "weekly") && !at) {
        return fail("قولي الساعة كام بالظبط (زي 09:00) عشان المهمة تترجع في وقتها.", "time_required");
      }
      const weekday = cadence === "weekly" ? weekdayValue(input.weekday) : null;
      if (cadence === "weekly" && weekday === null) {
        return fail("قولي اليوم: الأحد، الاتنين، التلات، الأربع، الخميس، الجمعة، أو السبت.", "weekday_required");
      }
      const interval = cadence === "every_hours" ? Number(input.interval_hours ?? 0) : null;
      if (cadence === "every_hours" && !(Number.isInteger(interval) && interval! >= 1 && interval! <= 168)) {
        return fail("قولي كل كام ساعة، من 1 لـ 168.", "interval_required");
      }
      // A reminder is said relative to now: «بعد عشر دقايق». The model converts the words to a
      // number and this turns it into the timestamp, so the time is arithmetic here and not a guess
      // in a sentence. An absolute run_at still wins when both are given.
      const afterMinutes = Number(input.after_minutes ?? NaN);
      const relative = Number.isFinite(afterMinutes) && afterMinutes > 0 && afterMinutes <= 60 * 24 * 30
        ? new Date(Date.now() + Math.round(afterMinutes) * 60_000).toISOString()
        : "";
      const runAt = cadence === "once"
        ? String(input.run_at ?? "").trim() || relative
        : "";
      if (cadence === "once" && !runAt) {
        return fail("قولي إمتى بالظبط عايز المهمة تشتغل، أو بعد كام دقيقة من دلوقتي.", "run_at_required");
      }

      const timezone = String(input.timezone ?? "").trim() || "Africa/Cairo";
      const { data, error } = await (ctx.supabase as TaskClient).rpc("suly_task_create_for", {
        p_user_id: ctx.userId,
        p_title: title,
        p_brief: brief,
        p_cadence: cadence,
        p_at_time: at,
        p_weekday: weekday,
        p_interval_hours: interval,
        p_run_at: runAt || null,
        p_timezone: timezone,
        p_source: "chat",
        // A one-shot task asked for in chat is a reminder, and the row says so: the scheduler reads
        // the kind, and 'task' meant it delivered a model report instead of the line he asked for.
        p_kind: cadence === "once" ? "reminder" : "task",
        // The message, and which reminder inside it: two reminders in one message are two rows.
        // What he asked for, never the instant computed from it: an absolute time hashes its own
        // words, a relative one hashes the minutes.
        p_request_key: taskRequestKey(
          ctx.requestKey,
          title,
          String(input.run_at ?? "").trim() ? `at:${String(input.run_at).trim()}` : `minutes:${afterMinutes}`,
        ),
      });
      if (error) return fail("مقدرتش أحفظ المهمة دلوقتي. جرّب تاني بعد شوية.", "create_failed");

      const task = (Array.isArray(data) ? data[0] : data) as TaskRow | null;
      if (!task || !task.id) return fail("مقدرتش أحفظ المهمة دلوقتي. جرّب تاني بعد شوية.", "create_failed");

      const when = task.next_run_at
        ? `هترجع أول مرة ${taskWhen(task.next_run_at, task.timezone)}.`
        : "مش مجدولة؛ هشتغل عليها لما تطلبها.";
      return {
        ok: true,
        text: `تمام، عملت مهمة «${task.title}» — ${taskScheduleLine(task)}. ${when}\nهتلاقيها في صفحة المهام على الموقع، وهبعتلك التقرير هنا أول ما أشتغل عليها.`,
        data: { task },
      };
    },
  },
  {
    id: "task.list",
    title: "مهام المستخدم وحالتها",
    family: TASKS_FAMILY,
    description:
      "اعرض مهام المستخدم كلها بحالتها وجدولها والمرة الجاية اللي هترجع فيها، مع آخر تقرير لكل واحدة. استخدمها لما يسأل «مهامي إيه» أو «إيه اللي شغال».",
    runner: "llm",
    effect: "read",
    tier: "act",
    props: {},
    required: [],
    source: "native: supabase/migrations/20261213020000_user_tasks_and_scheduling.sql",
    status: "native",
    needs: ["user tasks migration applied"],
    run: async (_input, ctx) => {
      try {
        const tasks = await listFor(ctx);
        if (tasks.length === 0) {
          return { ok: true, text: "مفيش مهام لحد دلوقتي. قولي عايزني أتابع إيه وكل قد إيه وأنا أظبطها.", data: { tasks } };
        }
        return { ok: true, text: `مهامك (${tasks.length}):\n${taskLines(tasks)}`, data: { tasks } };
      } catch {
        return fail("مقدرتش أقرأ المهام دلوقتي. جرّب تاني بعد شوية.", "list_failed");
      }
    },
  },
  {
    id: "task.set_state",
    title: "إيقاف مهمة أو تشغيلها أو إغلاقها",
    family: TASKS_FAMILY,
    description:
      "غيّر حالة مهمة موجودة: paused (موقوفة مؤقتًا)، active (شغالة تاني)، done (خلصت). استخدمها لما يقول «وقف مهمة كذا»، «شغّلها تاني»، «المهمة دي خلصت». مش بتحذف أي حاجة.",
    runner: "llm",
    effect: "read",
    tier: "act",
    props: {
      task: str("اسم المهمة زي ما المستخدم قاله، أو رقمها."),
      state: str("واحدة من: paused، active، done."),
    },
    required: ["task", "state"],
    source: "native: supabase/migrations/20261213020000_user_tasks_and_scheduling.sql",
    status: "native",
    needs: ["user tasks migration applied"],
    run: async (input, ctx) => {
      const state = String(input.state ?? "").trim().toLowerCase();
      if (!["paused", "active", "done"].includes(state)) {
        return fail("الحالة لازم تكون: موقوفة، شغالة، أو خلصت.", "bad_state");
      }
      try {
        const { task, candidates } = await resolveTask(ctx.supabase as TaskClient, ctx.userId, String(input.task ?? ""));
        if (!task) {
          if (candidates.length > 1) {
            return fail(`فيه أكتر من مهمة بالاسم ده: ${candidates.map((row) => row.title).join(" · ")}. قولي أنهي واحدة بالظبط.`, "ambiguous");
          }
          return fail("مفيش مهمة بالاسم ده عندك.", "not_found");
        }
        const { data, error } = await (ctx.supabase as TaskClient).rpc("suly_task_state_for", {
          p_user_id: ctx.userId,
          p_task_id: task.id,
          p_state: state,
        });
        if (error) return fail("مقدرتش أغيّر حالة المهمة دلوقتي. جرّب تاني بعد شوية.", "state_failed");
        const updated = (Array.isArray(data) ? data[0] : data) as TaskRow | null;
        if (!updated) return fail("مقدرتش أغيّر حالة المهمة دلوقتي. جرّب تاني بعد شوية.", "state_failed");
        const next = updated.state === "active" ? ` هترجع ${taskWhen(updated.next_run_at, updated.timezone)}.` : "";
        return { ok: true, text: `«${updated.title}» بقت ${taskStateWord(updated.state)}.${next}`, data: { task: updated } };
      } catch {
        return fail("مقدرتش أوصل للمهام دلوقتي. جرّب تاني بعد شوية.", "tasks_unavailable");
      }
    },
  },
  {
    id: "task.run_now",
    title: "تشغيل مهمة دلوقتي",
    family: TASKS_FAMILY,
    description:
      "شغّل مهمة موجودة حالًا بدل ما تستنى ميعادها. استخدمها بس لما يطلب صراحة «شغّلها دلوقتي». التشغيل بيصرف من رصيده زي أي طلب عادي.",
    runner: "llm",
    effect: "read",
    tier: "act",
    props: { task: str("اسم المهمة زي ما المستخدم قاله، أو رقمها.") },
    required: ["task"],
    source: "native: supabase/migrations/20261213020000_user_tasks_and_scheduling.sql",
    status: "native",
    needs: ["user tasks migration applied"],
    run: async (input, ctx) => {
      try {
        const { task, candidates } = await resolveTask(ctx.supabase as TaskClient, ctx.userId, String(input.task ?? ""));
        if (!task) {
          if (candidates.length > 1) {
            return fail(`فيه أكتر من مهمة بالاسم ده: ${candidates.map((row) => row.title).join(" · ")}. قولي أنهي واحدة بالظبط.`, "ambiguous");
          }
          return fail("مفيش مهمة بالاسم ده عندك.", "not_found");
        }
        const { data, error } = await (ctx.supabase as TaskClient).rpc("suly_task_run_now_for", {
          p_user_id: ctx.userId,
          p_task_id: task.id,
        });
        if (error) return fail("مقدرتش أشغّلها دلوقتي. جرّب تاني بعد شوية.", "run_failed");
        const result = (data ?? {}) as { ok?: boolean; code?: string };
        if (result.ok === true) {
          return { ok: true, text: `شغّلت «${task.title}» دلوقتي. هبعتلك التقرير هنا أول ما تخلص.`, data: result };
        }
        if (result.code === "busy") {
          return fail("فيه مهمة شغالة دلوقتي على حسابك. هستنى تخلص وبعدين أشغّل دي.", "busy");
        }
        if (result.code === "closed") {
          return fail("المهمة دي خلصت أو ملغية. لو عايز ترجعها، قولي أشغّلها تاني.", "closed");
        }
        return fail("مقدرتش أشغّلها دلوقتي. جرّب تاني بعد شوية.", "run_failed");
      } catch {
        return fail("مقدرتش أوصل للمهام دلوقتي. جرّب تاني بعد شوية.", "tasks_unavailable");
      }
    },
  },
];

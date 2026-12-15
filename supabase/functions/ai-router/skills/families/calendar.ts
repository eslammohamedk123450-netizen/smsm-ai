// Calendar: the person's own connected Google Calendar, through named Composio tool slugs.
//
// Tiers, the same three the rest of the skill layer uses, declared on every skill so the registry
// can refuse a family that skips one:
//   act        a `read` skill, runs alone (list, search, availability, and propose_event, which
//              prepares an action and never performs it)
//   approve    a `write` skill, refused by the agent loop until the person approves the preview
//              (create, update, delete)
//   hand_back  runs nothing at all: it returns the exact steps for something no agent should do on
//              his calendar, because it changes who can see it or whether it exists
//              (share_calendar, delete_calendar)
//
// Every skill runs on HIS connected account, never on a shared deployment credential: with no
// active Google Calendar connection the skill refuses and says so. Two defaults are forced on
// every write because Composio's own defaults would email people: send_updates="none" and
// create_meeting_room=false.
import { fail, int, str, arr, type SkillResult, type SkillSpec } from "../types.ts";
import {
  asRecord,
  busyBlocks,
  formatMoment,
  freeWindows,
  normalizeEvent,
  recordList,
  runWorkspaceTool,
  toRfc3339,
  WorkspaceError,
  type BusyBlock,
  type CalendarEvent,
} from "../lib/google_workspace.ts";

const ZONE = "Africa/Cairo";
/** More calendars than this in one request is refused, not truncated: a dropped calendar would
 *  report time as free that is actually taken. */
const MAX_BUSY_CALENDARS = 10;
const REPEAT_LABELS: Record<string, string> = {
  DAILY: "كل يوم",
  WEEKLY: "كل أسبوع",
  MONTHLY: "كل شهر",
  YEARLY: "كل سنة",
};
const NOT_CONNECTED =
  "محتاج أربط حساب جوجل كالندر بتاعك الأول عشان أقدر أشوف أو أعدّل مواعيدك. اربطه من صفحة الربط اللي هبعتهالك، وبعدها ارجع لي.";
const BAD_WINDOW = "محتاج الفترة بصيغة تاريخ صحيحة، زي 2026-12-10T09:00:00+02:00.";
const TOOL_FAILED = "جوجل كالندر رفض الطلب أو مش راضي يرد دلوقتي، فما عملتش حاجة. جرّب تاني بعد شوية.";

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(Math.trunc(parsed), min), max);
}

/** One place that turns a connection or tool failure into the sentence the person reads. */
function refusal(error: unknown): SkillResult {
  if (error instanceof WorkspaceError) {
    if (error.failure === "not_connected" || error.failure === "no_connection_service") return fail(NOT_CONNECTED, "not_connected");
    if (error.failure === "ambiguous_account") return fail("فيه أكتر من حساب جوجل كالندر متصل، ومش عارف أشتغل على أنهي واحد. سيب حساب واحد متصل وجرب تاني.", "ambiguous_account");
    if (error.failure === "tool_not_allowed") return fail("الأداة دي مش مسموح للوكيل يستخدمها.", "tool_not_allowed");
  }
  return fail(TOOL_FAILED, "tool_failed");
}

function windowOf(input: Record<string, unknown>): { timeMin: string; timeMax: string } | null {
  const timeMin = toRfc3339(input.time_min, ZONE);
  const timeMax = toRfc3339(input.time_max, ZONE);
  if (!timeMin || !timeMax) return null;
  if (new Date(timeMax).getTime() <= new Date(timeMin).getTime()) return null;
  return { timeMin, timeMax };
}

/** How far a list request with no dates reaches. «شوف الكالندر بتاعي بكرة» reached the skill as
 *  `{}` on 14 Dec because the planner named the tool and filled no arguments, and the answer was
 *  «محتاج الفترة بصيغة تاريخ صحيحة». Seven days from now in his own zone answers the question he
 *  actually asked; a window he gave is still honoured exactly. */
const DEFAULT_SPAN_DAYS = 7;

/** Wall-clock in his zone, the shape toRfc3339 reads as local rather than UTC. */
function localMoment(date: Date, timeZone = ZONE): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(date);
    const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? "";
    return `${part("year")}-${part("month")}-${part("day")}T${part("hour") === "24" ? "00" : part("hour")}:${part("minute")}:00`;
  } catch {
    return date.toISOString().slice(0, 19);
  }
}

/** The window a list request gets when the caller left it out, or left one end out. */
export function listWindow(input: Record<string, unknown>, now: Date): { timeMin: string; timeMax: string } | null {
  const rawMin = String(input.time_min ?? "").trim();
  const rawMax = String(input.time_max ?? "").trim();
  if (rawMin && rawMax) return windowOf(input);
  const spanMs = DEFAULT_SPAN_DAYS * 24 * 60 * 60 * 1000;
  const timeMin = toRfc3339(rawMin || localMoment(now), ZONE);
  const timeMax = toRfc3339(rawMax || localMoment(new Date(now.getTime() + spanMs)), ZONE);
  if (!timeMin || !timeMax) return null;
  if (new Date(timeMax).getTime() <= new Date(timeMin).getTime()) return null;
  return { timeMin, timeMax };
}

function eventLine(event: CalendarEvent): string {
  const start = formatMoment(event.start, ZONE);
  const end = formatMoment(event.end, ZONE);
  const where = event.location ? ` — ${event.location}` : "";
  return `- ${start} → ${end}: ${event.title}${where}`;
}

/** The repetition Google keeps on a series, as one short Arabic phrase plus the raw rule. */
function recurrenceOf(raw: unknown): { label: string; rule: string } | null {
  const record = asRecord(raw);
  const recurrence = Array.isArray(record.recurrence)
    ? record.recurrence.filter((entry): entry is string => typeof entry === "string")
    : [];
  const rule = recurrence.find((entry) => /^RRULE:/i.test(entry));
  if (!rule) return null;
  const frequency = /FREQ=([A-Z]+)/i.exec(rule)?.[1]?.toUpperCase() ?? "";
  return { label: REPEAT_LABELS[frequency] ?? "متكرر", rule };
}

function calendarIdOf(input: Record<string, unknown>): string {
  return typeof input.calendar_id === "string" && input.calendar_id.trim() ? input.calendar_id.trim() : "primary";
}

async function listEvents(
  input: Record<string, unknown>,
  ctx: Parameters<typeof runWorkspaceTool>[0] & { now?: () => Date },
  query?: string,
): Promise<SkillResult> {
  const window = listWindow(input, ctx.now?.() ?? new Date());
  if (!window) return fail(BAD_WINDOW, "bad_window");
  const args: Record<string, unknown> = {
    calendarId: calendarIdOf(input),
    timeMin: window.timeMin,
    timeMax: window.timeMax,
    singleEvents: true,
    maxResults: clampInt(input.max_results, 25, 1, 50),
  };
  // Google only allows orderBy=startTime together with singleEvents, and Drive-style text search
  // reads better in chronological order; a keyword search keeps Google's own relevance order.
  if (query) args.query = query;
  else args.orderBy = "startTime";
  let payload: unknown;
  try {
    payload = await runWorkspaceTool(ctx, "googlecalendar", "GOOGLECALENDAR_EVENTS_LIST", args);
  } catch (error) {
    return refusal(error);
  }
  const events = recordList(payload, ["items", "events", "result"]).map(normalizeEvent).filter((event) => event.id || event.title);
  const head = query
    ? `لقيت ${events.length} ميعاد فيه «${query}» في الفترة دي.`
    : `عندك ${events.length} ميعاد في الفترة دي.`;
  return {
    ok: true,
    text: events.length === 0 ? `${head}\nمفيش حاجة مسجلة.` : `${head}\n${events.map(eventLine).join("\n")}`,
    data: { time_min: window.timeMin, time_max: window.timeMax, events },
  };
}

async function busyFor(
  ctx: Parameters<typeof runWorkspaceTool>[0],
  timeMin: string,
  timeMax: string,
  calendarId: string,
): Promise<BusyBlock[]> {
  const payload = await runWorkspaceTool(ctx, "googlecalendar", "GOOGLECALENDAR_FREE_BUSY_QUERY", {
    items: [calendarId],
    timeMin,
    timeMax,
    timezone: ZONE,
  });
  return busyBlocks(payload);
}

export const CALENDAR_SKILLS: SkillSpec[] = [
  {
    id: "calendar.list_events",
    title: "مواعيد الفترة",
    family: "calendar",
    description:
      "يعرض مواعيد تقويم جوجل في فترة محددة. متعملهاش لو بيسأل عن ميعاد بالاسم أو عن شخص؛ ده calendar.search_events. استخدمها لما يسأل المستخدم عن يومه أو أسبوعه أو مواعيده الجاية.",
    runner: "llm",
    effect: "read",
    tier: "act",
    toolPath: "composio:GOOGLECALENDAR_EVENTS_LIST",
    props: {
      time_min: str("بداية الفترة بصيغة ISO، زي 2026-12-10T00:00:00+02:00. سيبها فاضية وأنا أعرض من دلوقتي 7 أيام"),
      time_max: str("نهاية الفترة بصيغة ISO"),
      calendar_id: str("معرّف التقويم، وافتراضيه primary"),
      max_results: int("أقصى عدد مواعيد (1-50)"),
    },
    required: [],
    source: "supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar",
    status: "ported_needs_key",
    needs: ["a connected Google Calendar account"],
    notes: "قراءة فقط: تعمل لوحدها على حساب المستخدم المتصل. وقت بدون منطقة زمنية يُقرأ بتوقيت القاهرة.",
    run: (input, ctx) => listEvents(input, ctx),
  },
  {
    id: "calendar.search_events",
    title: "بحث في المواعيد",
    family: "calendar",
    description:
      "يبحث في تقويم جوجل بكلمة أو اسم شخص داخل فترة. استخدمها لما يسأل المستخدم عن ميعاد معين بالاسم بدل ما يعرض الفترة كلها.",
    runner: "llm",
    effect: "read",
    tier: "act",
    toolPath: "composio:GOOGLECALENDAR_EVENTS_LIST",
    props: {
      query: str("الكلمة أو اسم الشخص اللي بيدور عليه"),
      time_min: str("بداية الفترة بصيغة ISO"),
      time_max: str("نهاية الفترة بصيغة ISO"),
      calendar_id: str("معرّف التقويم، وافتراضيه primary"),
      max_results: int("أقصى عدد نتائج (1-50)"),
    },
    required: ["query", "time_min", "time_max"],
    source: "supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar",
    status: "ported_needs_key",
    needs: ["a connected Google Calendar account"],
    notes: "قراءة فقط: تعمل لوحدها. نفس أداة العرض بس بكلمة بحث.",
    run: async (input, ctx) => {
      const query = String(input.query ?? "").trim();
      if (!query) return fail("محتاج الكلمة اللي أدور بيها.", "no_query");
      return await listEvents(input, ctx, query);
    },
  },
  {
    id: "calendar.availability",
    title: "الأوقات الفاضية",
    family: "calendar",
    description:
      "يحسب الأوقات المشغولة والفاضية في فترة من تقويم جوجل. متعملهاش لو عنده أكتر من تقويم أو قال «شوف كل تقاويمي»؛ ده calendar.free_busy. استخدمها لما يسأل المستخدم «امتى فاضي» أو قبل ما تقترح ميعاد.",
    runner: "llm",
    effect: "read",
    tier: "act",
    toolPath: "composio:GOOGLECALENDAR_FREE_BUSY_QUERY",
    props: {
      time_min: str("بداية الفترة بصيغة ISO"),
      time_max: str("نهاية الفترة بصيغة ISO"),
      calendar_id: str("معرّف التقويم، وافتراضيه primary"),
    },
    required: ["time_min", "time_max"],
    source: "supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar",
    status: "ported_needs_key",
    needs: ["a connected Google Calendar account"],
    notes: "قراءة فقط: تعمل لوحدها. الفسح الأقصر من ربع ساعة مش بتتحسب.",
    run: async (input, ctx) => {
      const window = windowOf(input);
      if (!window) return fail(BAD_WINDOW, "bad_window");
      let busy: BusyBlock[];
      try {
        busy = await busyFor(ctx, window.timeMin, window.timeMax, calendarIdOf(input));
      } catch (error) {
        return refusal(error);
      }
      const free = freeWindows(window.timeMin, window.timeMax, busy);
      return {
        ok: true,
        text: [
          `في الفترة دي عندك ${busy.length} وقت مشغول و${free.length} فراغ.`,
          ...busy.map((block) => `- مشغول: ${formatMoment(block.start, ZONE)} → ${formatMoment(block.end, ZONE)}`),
          ...free.map((block) => `- فاضي: ${formatMoment(block.start, ZONE)} → ${formatMoment(block.end, ZONE)}`),
        ].join("\n"),
        data: { time_min: window.timeMin, time_max: window.timeMax, busy, free },
      };
    },
  },
  {
    id: "calendar.propose_event",
    title: "اقتراح ميعاد",
    family: "calendar",
    description:
      "يجهّز اقتراح ميعاد ويعرض التعارضات مع مواعيده، من غير ما ينشئ حاجة. استخدمها قبل calendar.create_event عشان المستخدم يوافق على نص الميعاد.",
    runner: "llm",
    effect: "read",
    tier: "act",
    toolPath: "composio:GOOGLECALENDAR_FREE_BUSY_QUERY",
    props: {
      summary: str("عنوان الميعاد"),
      start: str("بداية الميعاد بصيغة ISO"),
      end: str("نهاية الميعاد بصيغة ISO"),
      location: str("المكان أو لينك الاجتماع، اختياري"),
      description: str("تفاصيل الميعاد، اختياري"),
      attendees: arr("إيميلات المدعوين، بس لو المستخدم ذكرهم بنفسه"),
    },
    required: ["summary", "start", "end"],
    source: "supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar",
    status: "ported_needs_key",
    needs: ["a connected Google Calendar account"],
    notes: "اقتراح فقط: ما بتنشئش حاجة وما بتبعتش دعوة لأي حد.",
    run: async (input, ctx) => {
      const summary = String(input.summary ?? "").trim();
      const start = toRfc3339(input.start, ZONE);
      const end = toRfc3339(input.end, ZONE);
      if (!summary) return fail("محتاج عنوان الميعاد.", "no_summary");
      if (!start || !end) return fail("محتاج بداية ونهاية الميعاد بصيغة تاريخ صحيحة.", "bad_window");
      if (new Date(end).getTime() <= new Date(start).getTime()) return fail("نهاية الميعاد لازم تكون بعد بدايته.", "bad_window");
      let busy: BusyBlock[];
      try {
        busy = await busyFor(ctx, start, end, calendarIdOf(input));
      } catch (error) {
        return refusal(error);
      }
      const conflicts = busy.filter((block) => new Date(block.start).getTime() < new Date(end).getTime()
        && new Date(block.end).getTime() > new Date(start).getTime());
      const attendees = Array.isArray(input.attendees)
        ? input.attendees.map((entry) => String(entry).trim()).filter((entry) => entry.includes("@"))
        : [];
      const proposal = {
        summary,
        start,
        end,
        time_zone: ZONE,
        location: typeof input.location === "string" && input.location.trim() ? input.location.trim() : null,
        description: typeof input.description === "string" && input.description.trim() ? input.description.trim() : null,
        attendees,
      };
      return {
        ok: true,
        text: [
          `الاقتراح: ${summary}، من ${formatMoment(start, ZONE)} لـ ${formatMoment(end, ZONE)} بتوقيت القاهرة.`,
          conflicts.length === 0
            ? "مفيش تعارض مع مواعيدك."
            : `فيه تعارض مع ${conflicts.length} ميعاد: ${conflicts.map((block) => `${formatMoment(block.start, ZONE)} → ${formatMoment(block.end, ZONE)}`).join("، ")}.`,
          attendees.length > 0 ? `المدعوين: ${attendees.join("، ")}.` : "من غير مدعوين.",
          "لسه ما اتعملش. لو موافق قولي أنشئه.",
        ].join("\n"),
        data: { proposal, conflicts },
      };
    },
  },
  {
    id: "calendar.create_event",
    title: "إنشاء ميعاد",
    family: "calendar",
    description:
      "ينشئ ميعاد في تقويم جوجل للمستخدم. لا تستخدمها غير لما يكون المستخدم طلب إنشاء الميعاد فعلاً؛ التنفيذ بيقف على موافقته الصريحة على المعاينة.",
    runner: "llm",
    effect: "write",
    requiresApproval: true,
    tier: "approve",
    toolPath: "composio:GOOGLECALENDAR_CREATE_EVENT",
    props: {
      summary: str("عنوان الميعاد"),
      start: str("بداية الميعاد بصيغة ISO"),
      end: str("نهاية الميعاد بصيغة ISO"),
      location: str("المكان، اختياري"),
      description: str("تفاصيل الميعاد، اختياري"),
      attendees: arr("إيميلات المدعوين، بس لو المستخدم كتبهم بنفسه"),
      attendees_approved_by_user: { type: "boolean", description: "true فقط لو المستخدم ذكر المدعوين بنفسه ووافق عليهم" },
      notify_attendees: { type: "boolean", description: "true فقط لو المستخدم طلب إن الدعوة تتبعت للمدعوين" },
    },
    required: ["summary", "start", "end"],
    source: "supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar",
    status: "ported_needs_key",
    needs: ["a connected Google Calendar account"],
    notes:
      "كتابة: ما تنفذش غير بعد موافقة صريحة على المعاينة. send_updates=none و create_meeting_room=false دايمًا إلا لو المستخدم طلب غير كده، فمفيش إيميل ولا لينك ميت بيطلعوا من غير كلامه.",
    run: async (input, ctx) => {
      const summary = String(input.summary ?? "").trim();
      const start = toRfc3339(input.start, ZONE);
      const end = toRfc3339(input.end, ZONE);
      if (!summary) return fail("محتاج عنوان الميعاد.", "no_summary");
      if (!start || !end) return fail("محتاج بداية ونهاية الميعاد بصيغة تاريخ صحيحة.", "bad_window");
      if (new Date(end).getTime() <= new Date(start).getTime()) return fail("نهاية الميعاد لازم تكون بعد بدايته.", "bad_window");
      const attendees = Array.isArray(input.attendees)
        ? input.attendees.map((entry) => String(entry).trim()).filter((entry) => entry.includes("@"))
        : [];
      if (attendees.length > 0 && input.attendees_approved_by_user !== true) {
        return fail(
          "الميعاد فيه مدعوين، وأنا مش هبعت دعوة لحد من غير ما تقولي أسماءهم وتوافق. قولي المدعوين وأنا أجهّز المعاينة.",
          "attendees_not_approved",
        );
      }
      const args: Record<string, unknown> = {
        calendar_id: calendarIdOf(input),
        summary,
        start_datetime: start,
        end_datetime: end,
        timezone: ZONE,
        send_updates: input.notify_attendees === true && attendees.length > 0 ? "all" : "none",
        create_meeting_room: input.create_meeting_room === true,
        ...(typeof input.location === "string" && input.location.trim() ? { location: input.location.trim() } : {}),
        ...(typeof input.description === "string" && input.description.trim() ? { description: input.description.trim() } : {}),
        ...(attendees.length > 0 ? { attendees } : {}),
      };
      let payload: unknown;
      try {
        payload = await runWorkspaceTool(ctx, "googlecalendar", "GOOGLECALENDAR_CREATE_EVENT", args);
      } catch (error) {
        return refusal(error);
      }
      const created = normalizeEvent(payload);
      return {
        ok: true,
        text: `تم إنشاء «${summary}» من ${formatMoment(start, ZONE)} لـ ${formatMoment(end, ZONE)} بتوقيت القاهرة.${created.link ? `\n${created.link}` : ""}`,
        data: {
          event_id: created.id || null,
          link: created.link,
          summary,
          start,
          end,
          attendees,
          notified: args.send_updates === "all",
        },
      };
    },
  },
  {
    id: "calendar.update_event",
    title: "تعديل ميعاد",
    family: "calendar",
    description:
      "يعدّل ميعاد موجود في تقويم جوجل (الوقت أو العنوان أو المكان). محتاج معرّف الميعاد من calendar.list_events أو calendar.search_events، والتنفيذ بيقف على موافقة المستخدم على المعاينة.",
    runner: "llm",
    effect: "write",
    requiresApproval: true,
    tier: "approve",
    toolPath: "composio:GOOGLECALENDAR_UPDATE_EVENT",
    props: {
      event_id: str("معرّف الميعاد اللي هيتعدل"),
      summary: str("العنوان الجديد"),
      start: str("البداية الجديدة بصيغة ISO"),
      end: str("النهاية الجديدة بصيغة ISO"),
      location: str("المكان الجديد، اختياري"),
      description: str("التفاصيل الجديدة، اختياري"),
      calendar_id: str("معرّف التقويم، وافتراضيه primary"),
    },
    required: ["event_id", "summary", "start", "end"],
    source: "supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar",
    status: "ported_needs_key",
    needs: ["a connected Google Calendar account"],
    notes:
      "كتابة: ما تنفذش غير بعد موافقة صريحة. التعديل بيبعت الميعاد كامل (العنوان والوقت) لأن جوجل بتستبدل الحقول اللي مش مبعوتة، فمينفعش تعديل جزئي من غير ما تشوف الميعاد الأول.",
    run: async (input, ctx) => {
      const eventId = String(input.event_id ?? "").trim();
      const summary = String(input.summary ?? "").trim();
      const start = toRfc3339(input.start, ZONE);
      const end = toRfc3339(input.end, ZONE);
      if (!eventId) return fail("محتاج معرّف الميعاد. هاته الأول من calendar.list_events.", "no_event");
      if (!summary) return fail("محتاج عنوان الميعاد الجديد.", "no_summary");
      if (!start || !end) return fail("محتاج بداية ونهاية الميعاد بصيغة تاريخ صحيحة.", "bad_window");
      if (new Date(end).getTime() <= new Date(start).getTime()) return fail("نهاية الميعاد لازم تكون بعد بدايته.", "bad_window");
      let payload: unknown;
      try {
        payload = await runWorkspaceTool(ctx, "googlecalendar", "GOOGLECALENDAR_UPDATE_EVENT", {
          event_id: eventId,
          calendar_id: calendarIdOf(input),
          summary,
          start_datetime: start,
          end_datetime: end,
          timezone: ZONE,
          send_updates: "none",
          create_meeting_room: false,
          ...(typeof input.location === "string" && input.location.trim() ? { location: input.location.trim() } : {}),
          ...(typeof input.description === "string" && input.description.trim() ? { description: input.description.trim() } : {}),
        });
      } catch (error) {
        return refusal(error);
      }
      const updated = normalizeEvent(payload);
      return {
        ok: true,
        text: `تم تعديل «${summary}» لبكرة ${formatMoment(start, ZONE)} → ${formatMoment(end, ZONE)} بتوقيت القاهرة.`,
        data: { event_id: updated.id || eventId, summary, start, end },
      };
    },
  },
  {
    id: "calendar.delete_event",
    title: "حذف ميعاد",
    family: "calendar",
    description:
      "يحذف ميعاد من تقويم جوجل. محتاج معرّف الميعاد، والتنفيذ بيقف على موافقة المستخدم على المعاينة. استخدمها بس لما يطلب الحذف صراحة.",
    runner: "llm",
    effect: "write",
    requiresApproval: true,
    tier: "approve",
    toolPath: "composio:GOOGLECALENDAR_DELETE_EVENT",
    props: {
      event_id: str("معرّف الميعاد اللي هيتحذف"),
      calendar_id: str("معرّف التقويم، وافتراضيه primary"),
      notify_attendees: { type: "boolean", description: "true فقط لو المستخدم طلب إن المدعوين ياخدوا إشعار بالحذف" },
    },
    required: ["event_id"],
    source: "supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar",
    status: "ported_needs_key",
    needs: ["a connected Google Calendar account"],
    notes: "كتابة: ما تنفذش غير بعد موافقة صريحة. send_updates=none إلا لو المستخدم طلب إشعار المدعوين.",
    run: async (input, ctx) => {
      const eventId = String(input.event_id ?? "").trim();
      if (!eventId) return fail("محتاج معرّف الميعاد. هاته الأول من calendar.list_events.", "no_event");
      try {
        await runWorkspaceTool(ctx, "googlecalendar", "GOOGLECALENDAR_DELETE_EVENT", {
          event_id: eventId,
          calendar_id: calendarIdOf(input),
          send_updates: input.notify_attendees === true ? "all" : "none",
        });
      } catch (error) {
        return refusal(error);
      }
      return {
        ok: true,
        text: "تم حذف الميعاد من تقويمك.",
        data: { event_id: eventId, deleted: true },
      };
    },
  },
  // -------------------------------------------------------------------------
  // hand_back: who can see the calendar, and whether it exists at all, are his
  // decisions. These two run nothing; they return the steps and say so.
  // -------------------------------------------------------------------------
  {
    id: "calendar.share_calendar",
    title: "خطوات مشاركة التقويم",
    family: "calendar",
    description:
      "يجهّز خطوات مشاركة تقويم جوجل مع شخص أو تغيير صلاحيته. ما بيشاركش التقويم بنفسه. استخدمها لما يطلب إن حد يشوف مواعيده أو يعدّلها.",
    runner: "llm",
    effect: "read",
    tier: "hand_back",
    props: {
      person: str("اسم أو إيميل الشخص اللي هيشوف التقويم"),
      level: str("الصلاحية المطلوبة: يقرأ بس، أو يشوف التغييرات، أو يغيّر التقويم"),
    },
    required: ["person"],
    source: "supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.googlecalendar (the ACL tools are deliberately absent)",
    status: "ported_needs_key",
    needs: ["a connected Google Calendar account to find the calendar"],
    notes:
      "تسليم: ما بتنفذش أي أداة أصلاً. مشاركة التقويم بتخلي حد يشوف كل مواعيده، و«يغيّر التقويم» معناها يقدر يضيف ويحذف، فالقرار له.",
    run: async (input) => {
      const person = String(input.person ?? "").trim();
      if (!person) return fail("محتاج اسم أو إيميل الشخص اللي هيشوف التقويم.", "no_person");
      const level = String(input.level ?? "").trim() || "يقرأ بس";
      return {
        ok: true,
        text: [
          "ما شاركتش التقويم. دي الخطوات:",
          "1. افتح تقويم جوجل من calendar.google.com.",
          "2. من إعدادات التقويم اللي عايز تشاركه، اختار «شارك مع أشخاص معيّنين».",
          `3. ضيف ${person}، واختار الصلاحية: ${level}.`,
          "4. لو الصلاحية «تغيير التقويم» معناها يقدر يضيف ويحذف مواعيدك، مش يقرأ بس.",
          "(أسماء الأزرار ممكن تختلف شوية حسب نسخة الواجهة عندك.)",
        ].join("\n"),
        data: { handoff: true, person, level },
      };
    },
  },
  {
    id: "calendar.recurring_events",
    title: "المواعيد المتكررة",
    family: "calendar",
    description:
      "يعرض المواعيد المتكررة (الاجتماع الأسبوعي أو الشهري) في تقويم جوجل داخل فترة، بقاعدة التكرار نفسها. استخدمها لما يسأل عن المواعيد الثابتة أو المتكررة، مش عن نسخة واحدة منها.",
    runner: "llm",
    effect: "read",
    tier: "act",
    toolPath: "composio:GOOGLECALENDAR_EVENTS_LIST",
    props: {
      time_min: str("بداية الفترة بصيغة ISO"),
      time_max: str("نهاية الفترة بصيغة ISO"),
      calendar_id: str("معرّف التقويم، وافتراضيه primary"),
      max_results: int("أقصى عدد سلاسل (1-50)"),
    },
    required: ["time_min", "time_max"],
    source: "supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar",
    status: "ported_needs_key",
    needs: ["a connected Google Calendar account"],
    notes:
      "قراءة فقط: تعمل لوحدها. بتسأل عن السلسلة نفسها (singleEvents=false) مش عن نسخها، فالسلسلة تظهر مرة واحدة بقاعدة تكرارها بدل ما تتكرر على كل يوم.",
    run: async (input, ctx) => {
      const window = windowOf(input);
      if (!window) return fail(BAD_WINDOW, "bad_window");
      let payload: unknown;
      try {
        payload = await runWorkspaceTool(ctx, "googlecalendar", "GOOGLECALENDAR_EVENTS_LIST", {
          calendarId: calendarIdOf(input),
          timeMin: window.timeMin,
          timeMax: window.timeMax,
          // A series is what this skill reports. Expanding it into one event per day is
          // calendar.list_events' job, and Google refuses orderBy on an unexpanded series anyway.
          singleEvents: false,
          maxResults: clampInt(input.max_results, 25, 1, 50),
        });
      } catch (error) {
        return refusal(error);
      }
      const entries = recordList(payload, ["items", "events", "result"])
        .map((raw) => ({ event: normalizeEvent(raw), repeat: recurrenceOf(raw) }))
        .filter((entry) => entry.event.id || entry.event.title);
      const repeating = entries.filter((entry) => entry.repeat !== null);
      const shown = repeating.length > 0 ? repeating : entries;
      const lines = shown.map(({ event, repeat }) => repeat
        ? `- ${event.title}: ${repeat.label} من ${formatMoment(event.start, ZONE)} (${repeat.rule}) — ${event.id || "بدون معرّف"}`
        : `- ${event.title}: ${formatMoment(event.start, ZONE)} — ${event.id || "بدون معرّف"}`);
      const head = repeating.length > 0
        ? `عندك ${repeating.length} ميعاد متكرر في الفترة دي، من إجمالي ${entries.length} ميعاد.`
        : `مفيش مواعيد متكررة في الفترة دي، وفيه ${entries.length} ميعاد عادي.`;
      return {
        ok: true,
        text: shown.length === 0 ? `${head}\nمفيش حاجة مسجلة.` : `${head}\n${lines.join("\n")}`,
        data: {
          time_min: window.timeMin,
          time_max: window.timeMax,
          recurring: repeating.length,
          total: entries.length,
          series: shown.map(({ event, repeat }) => ({ ...event, recurrence: repeat?.rule ?? null })),
        },
      };
    },
  },
  {
    id: "calendar.delete_calendar",
    title: "خطوات حذف تقويم",
    family: "calendar",
    description:
      "يجهّز خطوات حذف تقويم جوجل بالكامل. ما بيحذفش تقويم بنفسه. استخدمها بس لما يطلب حذف تقويم صراحة.",
    runner: "llm",
    effect: "read",
    tier: "hand_back",
    props: {
      calendar_name: str("اسم التقويم اللي هيتحذف"),
    },
    required: ["calendar_name"],
    source: "supabase/functions/_shared/composio.ts#COMPOSIO_EXPLICIT_TOOLS.googlecalendar (calendar lifecycle is deliberately absent)",
    status: "ported_needs_key",
    needs: ["a connected Google Calendar account to find the calendar"],
    notes: "تسليم: ما بتنفذش أي أداة أصلاً. حذف التقويم بيمسح كل مواعيده ومش بيرجع.",
    run: async (input) => {
      const name = String(input.calendar_name ?? "").trim();
      if (!name) return fail("محتاج اسم التقويم اللي هيتحذف.", "no_calendar");
      return {
        ok: true,
        text: [
          `ما حذفتش «${name}». دي الخطوات:`,
          "1. لو التقويم فيه مواعيد محتاجها، نزّلها الأول من إعدادات التقويم: Import & export ثم Export.",
          "2. افتح calendar.google.com، ومن إعدادات التقويم انزل لآخر الصفحة.",
          `3. اختار «حذف التقويم» جنب «${name}».`,
          "4. الحذف بيمسح كل مواعيد التقويم، ومش بيرجع. اتأكد إن ده التقويم الصح.",
        ].join("\n"),
        data: { handoff: true, calendar_name: name },
      };
    },
  },
  {
    id: "calendar.free_busy",
    title: "الانشغال في أكتر من تقويم",
    family: "calendar",
    description:
      "يجمع الأوقات المشغولة والفاضية في فترة من أكتر من تقويم جوجل في نفس الوقت. استخدمها لما المستخدم عنده أكتر من تقويم أو يقول «شوف كل تقاويمي»؛ و calendar.availability لما يكون تقويم واحد.",
    runner: "llm",
    effect: "read",
    tier: "act",
    toolPath: "composio:GOOGLECALENDAR_FREE_BUSY_QUERY",
    props: {
      time_min: str("بداية الفترة بصيغة ISO"),
      time_max: str("نهاية الفترة بصيغة ISO"),
      calendars: arr("معرّفات التقاويم اللي يسأل عنها، وافتراضيه primary"),
    },
    required: ["time_min", "time_max"],
    source: "supabase/functions/_shared/composio.ts#COMPOSIO_TOOLKITS.googlecalendar",
    status: "ported_needs_key",
    needs: ["a connected Google Calendar account"],
    notes:
      "قراءة فقط: تعمل لوحدها. لو المستخدم سمّى أكتر من 10 تقاويم بترفض بدل ما تسيب واحد منهم من غير ما تقول، والفراغات المحسوبة هي اللي فاضية في كل التقاويم المطلوبة.",
    run: async (input, ctx) => {
      const window = windowOf(input);
      if (!window) return fail(BAD_WINDOW, "bad_window");
      const named = Array.isArray(input.calendars)
        ? input.calendars.map((entry) => String(entry).trim()).filter((entry) => entry.length > 0)
        : [];
      const calendars = [...new Set(named.length > 0 ? named : ["primary"])];
      if (calendars.length > MAX_BUSY_CALENDARS) {
        return fail(
          `أقدر أسأل عن ${MAX_BUSY_CALENDARS} تقويم في المرة. قلّل القائمة، لأني مش هسيب تقويم منها من غير ما أقولك.`,
          "too_many_calendars",
        );
      }
      let payload: unknown;
      try {
        payload = await runWorkspaceTool(ctx, "googlecalendar", "GOOGLECALENDAR_FREE_BUSY_QUERY", {
          items: calendars,
          timeMin: window.timeMin,
          timeMax: window.timeMax,
          timezone: ZONE,
        });
      } catch (error) {
        return refusal(error);
      }
      const busy = busyBlocks(payload);
      const free = freeWindows(window.timeMin, window.timeMax, busy);
      return {
        ok: true,
        text: [
          `سألت عن ${calendars.length} تقويم: ${calendars.join("، ")}.`,
          `المشغول ${busy.length} فترة، واللي فاضي في كل التقاويم ${free.length} فترة.`,
          ...busy.map((block) => `- مشغول: ${formatMoment(block.start, ZONE)} → ${formatMoment(block.end, ZONE)}`),
          ...free.map((block) => `- فاضي: ${formatMoment(block.start, ZONE)} → ${formatMoment(block.end, ZONE)}`),
        ].join("\n"),
        data: { time_min: window.timeMin, time_max: window.timeMax, calendars, busy, free },
      };
    },
  },
];

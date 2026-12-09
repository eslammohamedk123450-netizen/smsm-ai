// Calendar: the person's own connected Google Calendar, through named Composio tool slugs.
//
// Tiers, the same three the rest of the skill layer uses:
//   act      a `read` skill, runs alone (list, search, availability)
//   propose  a `read` skill that prepares an action and never performs it (propose_event)
//   approve  a `write` skill, refused by the agent loop until the person approves the preview
//            (create, update, delete)
//
// Every skill runs on HIS connected account, never on a shared deployment credential: with no
// active Google Calendar connection the skill refuses and says so. Two defaults are forced on
// every write because Composio's own defaults would email people: send_updates="none" and
// create_meeting_room=false.
import { fail, int, str, arr, type SkillResult, type SkillSpec } from "../types.ts";
import {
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
const NOT_CONNECTED =
  "محتاج أربط حساب جوجل كالندر بتاعك الأول عشان أقدر أشوف أو أعدّل مواعيدك. اربطه من شاشة التطبيقات المتصلة، وبعدها ارجع لي.";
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

function eventLine(event: CalendarEvent): string {
  const start = formatMoment(event.start, ZONE);
  const end = formatMoment(event.end, ZONE);
  const where = event.location ? ` — ${event.location}` : "";
  return `- ${start} → ${end}: ${event.title}${where}`;
}

function calendarIdOf(input: Record<string, unknown>): string {
  return typeof input.calendar_id === "string" && input.calendar_id.trim() ? input.calendar_id.trim() : "primary";
}

async function listEvents(
  input: Record<string, unknown>,
  ctx: Parameters<typeof runWorkspaceTool>[0],
  query?: string,
): Promise<SkillResult> {
  const window = windowOf(input);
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
      "يعرض مواعيد تقويم جوجل في فترة محددة. استخدمها لما يسأل المستخدم عن يومه أو أسبوعه أو مواعيده الجاية.",
    runner: "llm",
    effect: "read",
    toolPath: "composio:GOOGLECALENDAR_EVENTS_LIST",
    props: {
      time_min: str("بداية الفترة بصيغة ISO، زي 2026-12-10T00:00:00+02:00"),
      time_max: str("نهاية الفترة بصيغة ISO"),
      calendar_id: str("معرّف التقويم، وافتراضيه primary"),
      max_results: int("أقصى عدد مواعيد (1-50)"),
    },
    required: ["time_min", "time_max"],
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
      "يحسب الأوقات المشغولة والفاضية في فترة من تقويم جوجل. استخدمها لما يسأل المستخدم «امتى فاضي» أو قبل ما تقترح ميعاد.",
    runner: "llm",
    effect: "read",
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
];

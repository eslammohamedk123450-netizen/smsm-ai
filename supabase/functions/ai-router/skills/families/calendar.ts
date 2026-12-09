// Calendar: the person's own Google Calendar, read and written through exact Google endpoints.
//
// Tiers, the same three the rest of the skill layer uses:
//   act      a `read` skill, runs alone (list, search, availability)
//   propose  a `read` skill that prepares an action and never performs it (propose_event)
//   approve  a `write` skill, refused by the agent loop until the person approves the preview
//            (create_event). It never emails a guest: sendUpdates stays "none" unless he asked.
import { fail, int, str, arr, type SkillResult, type SkillSpec } from "../types.ts";
import {
  calendarBusy,
  createCalendarEvent,
  formatMoment,
  freeWindows,
  listCalendarEvents,
  resolveGoogleToken,
  toRfc3339,
  type CalendarEvent,
  type GoogleClient,
} from "../lib/google.ts";

const NO_CALENDAR =
  "محتاج أربط حساب جوجل كالندر الأول عشان أقدر أشوف أو أعدّل مواعيدك. اربطه من شاشة التطبيقات المتصلة.";
const BAD_WINDOW = "محتاج الفترة بصيغة تاريخ صحيحة، زي 2026-12-10T09:00:00+02:00.";
const ZONE = "Africa/Cairo";

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(Math.trunc(parsed), min), max);
}

function clientFor(ctx: { googleAccessToken?: Partial<Record<"calendar" | "drive", string>>; httpFetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response> }): GoogleClient | null {
  const token = resolveGoogleToken("calendar", ctx);
  if (!token) return null;
  return { token, fetchImpl: ctx.httpFetch };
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

async function listSkill(input: Record<string, unknown>, ctx: Parameters<typeof clientFor>[0], query?: string): Promise<SkillResult> {
  const client = clientFor(ctx);
  if (!client) return fail(NO_CALENDAR, "not_connected");
  const window = windowOf(input);
  if (!window) return fail(BAD_WINDOW, "bad_window");
  const events = await listCalendarEvents(client, {
    ...window,
    query,
    maxResults: clampInt(input.max_results, 25, 1, 50),
  });
  const head = query
    ? `لقيت ${events.length} ميعاد فيه «${query}» في الفترة دي.`
    : `عندك ${events.length} ميعاد في الفترة دي.`;
  return {
    ok: true,
    text: events.length === 0 ? `${head}\nمفيش حاجة مسجلة.` : `${head}\n${events.map(eventLine).join("\n")}`,
    data: { time_min: window.timeMin, time_max: window.timeMax, events },
  };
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
    toolPath: "GET https://www.googleapis.com/calendar/v3/calendars/{calendarId}/events",
    props: {
      time_min: str("بداية الفترة بصيغة ISO، زي 2026-12-10T00:00:00+02:00"),
      time_max: str("نهاية الفترة بصيغة ISO"),
      max_results: int("أقصى عدد مواعيد (1-50)"),
    },
    required: ["time_min", "time_max"],
    source: "supabase/functions/ai-router/agent/executor.ts#calendarManager",
    status: "ported_needs_key",
    needs: ["GOOGLE_CALENDAR_TOKEN in the function secrets"],
    notes: "قراءة فقط: تعمل لوحدها. وقت بدون منطقة زمنية يُقرأ بتوقيت القاهرة.",
    run: (input, ctx) => listSkill(input, ctx),
  },
  {
    id: "calendar.search_events",
    title: "بحث في المواعيد",
    family: "calendar",
    description:
      "يبحث في تقويم جوجل بكلمة أو اسم شخص داخل فترة. استخدمها لما يسأل المستخدم عن ميعاد معين بالاسم بدل ما يعرض الفترة كلها.",
    runner: "llm",
    effect: "read",
    toolPath: "GET https://www.googleapis.com/calendar/v3/calendars/{calendarId}/events?q=",
    props: {
      query: str("الكلمة أو اسم الشخص اللي بيدور عليه"),
      time_min: str("بداية الفترة بصيغة ISO"),
      time_max: str("نهاية الفترة بصيغة ISO"),
      max_results: int("أقصى عدد نتائج (1-50)"),
    },
    required: ["query", "time_min", "time_max"],
    source: "supabase/functions/ai-router/agent/executor.ts#calendarManager",
    status: "ported_needs_key",
    needs: ["GOOGLE_CALENDAR_TOKEN in the function secrets"],
    notes: "قراءة فقط: تعمل لوحدها. البحث بكلمة واحدة أقرب للصواب من جملة كاملة.",
    run: async (input, ctx) => {
      const query = String(input.query ?? "").trim();
      if (!query) return fail("محتاج الكلمة اللي أدور بيها.", "no_query");
      return await listSkill(input, ctx, query);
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
    toolPath: "POST https://www.googleapis.com/calendar/v3/freeBusy",
    props: {
      time_min: str("بداية الفترة بصيغة ISO"),
      time_max: str("نهاية الفترة بصيغة ISO"),
      calendar_id: str("معرّف التقويم، وافتراضيه primary"),
    },
    required: ["time_min", "time_max"],
    source: "supabase/functions/ai-router/agent/executor.ts#calendarManager",
    status: "ported_needs_key",
    needs: ["GOOGLE_CALENDAR_TOKEN in the function secrets"],
    notes: "قراءة فقط: تعمل لوحدها. الفسح الأقصر من ربع ساعة مش بتتحسب.",
    run: async (input, ctx) => {
      const client = clientFor(ctx);
      if (!client) return fail(NO_CALENDAR, "not_connected");
      const window = windowOf(input);
      if (!window) return fail(BAD_WINDOW, "bad_window");
      const calendarId = typeof input.calendar_id === "string" && input.calendar_id.trim() ? input.calendar_id.trim() : "primary";
      const busy = await calendarBusy(client, { ...window, calendarId });
      const free = freeWindows(window.timeMin, window.timeMax, busy);
      const busyLines = busy.map((block) => `- مشغول: ${formatMoment(block.start, ZONE)} → ${formatMoment(block.end, ZONE)}`);
      const freeLines = free.map((block) => `- فاضي: ${formatMoment(block.start, ZONE)} → ${formatMoment(block.end, ZONE)}`);
      return {
        ok: true,
        text: [
          `في الفترة دي عندك ${busy.length} وقت مشغول و${free.length} فراغ.`,
          ...busyLines,
          ...freeLines,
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
    toolPath: "POST https://www.googleapis.com/calendar/v3/freeBusy",
    props: {
      summary: str("عنوان الميعاد"),
      start: str("بداية الميعاد بصيغة ISO"),
      end: str("نهاية الميعاد بصيغة ISO"),
      location: str("المكان أو لينك الاجتماع، اختياري"),
      description: str("تفاصيل الميعاد، اختياري"),
      attendees: arr("إيميلات المدعوين، بس لو المستخدم ذكرهم بنفسه"),
    },
    required: ["summary", "start", "end"],
    source: "supabase/functions/ai-router/agent/executor.ts#calendarManager",
    status: "ported_needs_key",
    needs: ["GOOGLE_CALENDAR_TOKEN in the function secrets"],
    notes: "اقتراح فقط: ما بتنشئش حاجة وما بتبعتش دعوة لأي حد.",
    run: async (input, ctx) => {
      const client = clientFor(ctx);
      if (!client) return fail(NO_CALENDAR, "not_connected");
      const summary = String(input.summary ?? "").trim();
      const start = toRfc3339(input.start, ZONE);
      const end = toRfc3339(input.end, ZONE);
      if (!summary) return fail("محتاج عنوان الميعاد.", "no_summary");
      if (!start || !end) return fail("محتاج بداية ونهاية الميعاد بصيغة تاريخ صحيحة.", "bad_window");
      if (new Date(end).getTime() <= new Date(start).getTime()) return fail("نهاية الميعاد لازم تكون بعد بدايته.", "bad_window");
      const busy = await calendarBusy(client, { timeMin: start, timeMax: end });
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
      const lines = [
        `الاقتراح: ${summary}، من ${formatMoment(start, ZONE)} لـ ${formatMoment(end, ZONE)} بتوقيت القاهرة.`,
        conflicts.length === 0
          ? "مفيش تعارض مع مواعيدك."
          : `فيه تعارض مع ${conflicts.length} ميعاد: ${conflicts.map((block) => `${formatMoment(block.start, ZONE)} → ${formatMoment(block.end, ZONE)}`).join("، ")}.`,
        attendees.length > 0 ? `المدعوين: ${attendees.join("، ")}.` : "من غير مدعوين.",
        "لسه ما اتعملش. لو موافق قولي أنشئه.",
      ];
      return { ok: true, text: lines.join("\n"), data: { proposal, conflicts } };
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
    toolPath: "POST https://www.googleapis.com/calendar/v3/calendars/{calendarId}/events",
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
    source: "supabase/functions/ai-router/agent/executor.ts#calendarManager",
    status: "ported_needs_key",
    needs: ["GOOGLE_CALENDAR_TOKEN in the function secrets"],
    notes:
      "كتابة: ما تنفذش غير بعد موافقة صريحة على المعاينة. sendUpdates=none دايمًا إلا لو المستخدم طلب إرسال الدعوات، فمفيش إيميل بيخرج لأي حد من غير كلامه.",
    run: async (input, ctx) => {
      const client = clientFor(ctx);
      if (!client) return fail(NO_CALENDAR, "not_connected");
      const summary = String(input.summary ?? "").trim();
      const start = toRfc3339(input.start, ZONE);
      const end = toRfc3339(input.end, ZONE);
      if (!summary) return fail("محتاج عنوان الميعاد.", "no_summary");
      if (!start || !end) return fail("محتاج بداية ونهاية الميعاد بصيغة تاريخ صحيحة.", "bad_window");
      if (new Date(end).getTime() <= new Date(start).getTime()) return fail("نهاية الميعاد لازم تكون بعد بدايته.", "bad_window");
      const attendees = Array.isArray(input.attendees)
        ? input.attendees.map((entry) => String(entry).trim()).filter((entry) => entry.includes("@"))
        : [];
      // A guest list is his words, not the model's: no invitation goes anywhere unless he named the
      // people himself in this conversation.
      if (attendees.length > 0 && input.attendees_approved_by_user !== true) {
        return fail(
          "الميعاد فيه مدعوين، وأنا مش هبعت دعوة لحد من غير ما تقولي أسماءهم وتوافق. قولي المدعوين وأنا أجهّز المعاينة.",
          "attendees_not_approved",
        );
      }
      const event = await createCalendarEvent(client, {
        summary,
        start,
        end,
        timeZone: ZONE,
        location: typeof input.location === "string" && input.location.trim() ? input.location.trim() : undefined,
        description: typeof input.description === "string" && input.description.trim() ? input.description.trim() : undefined,
        attendees,
        notifyAttendees: input.notify_attendees === true,
      });
      return {
        ok: true,
        text: `تم إنشاء «${event.title}» من ${formatMoment(event.start, ZONE)} لـ ${formatMoment(event.end, ZONE)} بتوقيت القاهرة.${event.link ? `\n${event.link}` : ""}`,
        data: { event_id: event.id, link: event.link, summary: event.title, start: event.start, end: event.end, attendees: event.attendees },
      };
    },
  },
];

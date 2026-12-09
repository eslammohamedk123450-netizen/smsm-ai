// One test per calendar and Drive skill.
//
// The tests drive the real registry, the real runner and the real Google client. Only the network
// is stubbed, so the URL and the body each skill sends is asserted exactly as it would leave the
// function. The signed-in identity is the QA account the skills are verified against.
import { assert, assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { CALENDAR_SKILLS } from "./calendar.ts";
import { DRIVE_SKILLS } from "./drive.ts";
import { SKILLS, skillAgentTools } from "../registry.ts";
import { runSkill } from "../runner.ts";
import { runAgentLoop } from "../../agent/orchestrator.ts";
import type { SkillContext } from "../types.ts";

const QA_UID = "d3bf43e3-2032-4b96-90cf-e5328dff58e7";
const QA_EMAIL = "qa-test@smsm-ai.example";
const TOKEN = "qa-google-access-token";

type Call = { url: string; method: string; body: string | null; authorization: string | null };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function text(body: string, status = 200): Response {
  return new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
}

function harness(respond: (call: Call) => Response | null, options: { token?: boolean; storage?: boolean } = {}) {
  const calls: Call[] = [];
  const uploads: Array<{ filename: string; mime: string; bytes: number }> = [];
  const httpFetch = async (input: string | URL | Request, init: RequestInit = {}) => {
    const headers = new Headers(init.headers ?? {});
    const call: Call = {
      url: String(input),
      method: String(init.method ?? "GET").toUpperCase(),
      body: typeof init.body === "string" ? init.body : null,
      authorization: headers.get("authorization"),
    };
    calls.push(call);
    const response = respond(call);
    if (!response) throw new Error(`unstubbed call: ${call.method} ${call.url}`);
    return response;
  };
  const ctx: SkillContext = {
    supabase: {} as never,
    userId: QA_UID,
    ...(options.token === false ? {} : { googleAccessToken: { calendar: TOKEN, drive: TOKEN } }),
    httpFetch,
    ...(options.storage === false
      ? {}
      : {
        upload: async ({ bytes, filename, mime }) => {
          uploads.push({ filename, mime, bytes: bytes.byteLength });
          return { url: `https://files.example/${encodeURIComponent(filename)}`, path: `skills/${filename}` };
        },
      }),
  };
  return { ctx, calls, uploads };
}

const WINDOW = { time_min: "2026-12-10T00:00:00+02:00", time_max: "2026-12-11T00:00:00+02:00" };

const EVENTS = {
  items: [{
    id: "evt-1",
    summary: "Standup",
    location: "Meet",
    start: { dateTime: "2026-12-10T09:00:00+02:00" },
    end: { dateTime: "2026-12-10T09:30:00+02:00" },
    attendees: [{ email: QA_EMAIL }],
    htmlLink: "https://calendar.google.com/calendar/event?eid=evt-1",
  }],
};

const BUSY = {
  calendars: {
    primary: { busy: [{ start: "2026-12-10T10:00:00+02:00", end: "2026-12-10T11:00:00+02:00" }] },
  },
};

// ---------------------------------------------------------------------------
// Calendar
// ---------------------------------------------------------------------------

Deno.test("calendar.list_events reads the requested window from Google Calendar", async () => {
  const h = harness((call) => call.url.includes("/calendars/primary/events?") ? json(EVENTS) : null);
  const result = await runSkill("calendar.list_events", WINDOW, h.ctx);
  assertEquals(result.ok, true, result.text);
  const call = h.calls[0];
  assertEquals(call.method, "GET");
  assert(call.url.startsWith("https://www.googleapis.com/calendar/v3/calendars/primary/events?"), call.url);
  assertStringIncludes(call.url, `timeMin=${encodeURIComponent(WINDOW.time_min)}`);
  assertStringIncludes(call.url, `timeMax=${encodeURIComponent(WINDOW.time_max)}`);
  assertStringIncludes(call.url, "singleEvents=true");
  assertEquals(call.authorization, `Bearer ${TOKEN}`);
  const data = result.data as { events: Array<{ id: string; title: string }> };
  assertEquals(data.events.length, 1);
  assertEquals(data.events[0].id, "evt-1");
  assertEquals(data.events[0].title, "Standup");
});

Deno.test("calendar.search_events sends the words as q and keeps the window", async () => {
  const h = harness((call) => call.url.includes("/events?") ? json(EVENTS) : null);
  const result = await runSkill("calendar.search_events", { query: "standup", ...WINDOW }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const call = h.calls[0];
  assertStringIncludes(call.url, `q=${encodeURIComponent("standup")}`);
  assertStringIncludes(call.url, `timeMin=${encodeURIComponent(WINDOW.time_min)}`);
  assertEquals((result.data as { events: unknown[] }).events.length, 1);
});

Deno.test("calendar.availability turns the busy blocks into the free time in the window", async () => {
  const h = harness((call) => call.url.endsWith("/freeBusy") ? json(BUSY) : null);
  const result = await runSkill("calendar.availability", WINDOW, h.ctx);
  assertEquals(result.ok, true, result.text);
  const call = h.calls[0];
  assertEquals(call.method, "POST");
  assertEquals(call.url, "https://www.googleapis.com/calendar/v3/freeBusy");
  const body = JSON.parse(String(call.body));
  assertEquals(body.timeMin, WINDOW.time_min);
  assertEquals(body.timeMax, WINDOW.time_max);
  assertEquals(body.items, [{ id: "primary" }]);
  const data = result.data as { busy: unknown[]; free: Array<{ start: string; end: string }> };
  assertEquals(data.busy.length, 1);
  assertEquals(data.free.length, 2);
  assertStringIncludes(result.text, "10:00");
});

Deno.test("calendar.propose_event proposes and never writes", async () => {
  const h = harness((call) => call.url.endsWith("/freeBusy") ? json(BUSY) : null);
  const result = await runSkill("calendar.propose_event", {
    summary: "مراجعة",
    start: "2026-12-10T10:30:00+02:00",
    end: "2026-12-10T11:30:00+02:00",
  }, h.ctx);
  assertEquals(result.ok, true, result.text);
  assertEquals(h.calls.every((call) => call.method === "POST" && call.url.endsWith("/freeBusy")), true);
  const data = result.data as { proposal: { summary: string }; conflicts: unknown[] };
  assertEquals(data.proposal.summary, "مراجعة");
  assertEquals(data.conflicts.length, 1);
});

Deno.test("calendar.create_event refuses guests the person never named, and sends nothing", async () => {
  const h = harness(() => null);
  const result = await runSkill("calendar.create_event", {
    summary: "مراجعة",
    start: "2026-12-10T10:30:00+02:00",
    end: "2026-12-10T11:30:00+02:00",
    attendees: [QA_EMAIL],
  }, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "attendees_not_approved");
  assertEquals(h.calls.length, 0, "a refused write must not reach the network");
});

Deno.test("calendar.create_event creates the approved event without emailing anyone", async () => {
  const h = harness((call) => call.url.includes("/events?") ? json({ id: "evt-new", htmlLink: "https://calendar.google.com/calendar/event?eid=evt-new" }) : null);
  const result = await runSkill("calendar.create_event", {
    summary: "مراجعة",
    start: "2026-12-10T10:30:00+02:00",
    end: "2026-12-10T11:30:00+02:00",
  }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const call = h.calls[0];
  assertEquals(call.method, "POST");
  assertStringIncludes(call.url, "/calendars/primary/events");
  assertStringIncludes(call.url, "sendUpdates=none");
  const body = JSON.parse(String(call.body));
  assertEquals(body.summary, "مراجعة");
  assertEquals(body.start.dateTime, "2026-12-10T10:30:00+02:00");
  assertEquals(body.attendees, undefined);
  assertEquals((result.data as { event_id: string }).event_id, "evt-new");
});

Deno.test("calendar.create_event invites the guests he named, and only when he approved them", async () => {
  const h = harness((call) => call.url.includes("/events?") ? json({ id: "evt-new" }) : null);
  const result = await runSkill("calendar.create_event", {
    summary: "مراجعة",
    start: "2026-12-10T10:30:00+02:00",
    end: "2026-12-10T11:30:00+02:00",
    attendees: [QA_EMAIL],
    attendees_approved_by_user: true,
  }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const body = JSON.parse(String(h.calls[0].body));
  assertEquals(body.attendees, [{ email: QA_EMAIL }]);
  assertStringIncludes(h.calls[0].url, "sendUpdates=none");
});

Deno.test("the agent loop stops a calendar write until the person approves it", async () => {
  let executions = 0;
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "حطلي ميعاد مراجعة بكرة 10:30" }],
    tools: skillAgentTools(),
    plan: async () => ({
      action: "tool" as const,
      tool: "calendar.create_event",
      input: { summary: "مراجعة", start: "2026-12-10T10:30:00+02:00", end: "2026-12-10T11:30:00+02:00" },
    }),
    execute: async () => { executions += 1; return { ok: true }; },
  });
  assertEquals(result.status, "needs_confirmation");
  assertEquals((result as { tool?: string }).tool, "calendar.create_event");
  assertEquals(executions, 0, "no write before approval");
});

// ---------------------------------------------------------------------------
// Drive
// ---------------------------------------------------------------------------

const FILES = {
  files: [{
    id: "file-1",
    name: "خطة.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    modifiedTime: "2026-12-01T10:00:00.000Z",
    webViewLink: "https://drive.google.com/file/d/file-1/view",
  }],
};

Deno.test("drive.search asks Drive for matching files only", async () => {
  const h = harness((call) => call.url.includes("/drive/v3/files?") ? json(FILES) : null);
  const result = await runSkill("drive.search", { query: "خطة" }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const call = h.calls[0];
  assertEquals(call.method, "GET");
  assert(call.url.startsWith("https://www.googleapis.com/drive/v3/files?"), call.url);
  const query = new URL(call.url).searchParams.get("q") ?? "";
  assertStringIncludes(query, "trashed = false");
  assertStringIncludes(query, "fullText contains 'خطة'");
  const data = result.data as { files: Array<{ id: string; name: string }> };
  assertEquals(data.files[0].id, "file-1");
  assertEquals(data.files[0].name, "خطة.docx");
});

Deno.test("drive.read_file exports a Google Doc as text", async () => {
  const h = harness((call) => {
    if (call.url.includes("/export?")) return text("محضر الاجتماع\nقرار أول");
    if (call.url.includes("/files/doc-1?")) return json({ id: "doc-1", name: "محضر", mimeType: "application/vnd.google-apps.document" });
    return null;
  });
  const result = await runSkill("drive.read_file", { file_id: "doc-1" }, h.ctx);
  assertEquals(result.ok, true, result.text);
  assertStringIncludes(h.calls[0].url, "https://www.googleapis.com/drive/v3/files/doc-1?fields=");
  assertStringIncludes(h.calls[1].url, "/files/doc-1/export?mimeType=");
  assertStringIncludes(h.calls[1].url, encodeURIComponent("text/plain"));
  assertStringIncludes(result.text, "محضر الاجتماع");
});

Deno.test("drive.read_file refuses a binary file and points at the download skill", async () => {
  const h = harness((call) => call.url.includes("/files/bin-1?")
    ? json({ id: "bin-1", name: "صورة.png", mimeType: "image/png" })
    : null);
  const result = await runSkill("drive.read_file", { file_id: "bin-1" }, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "binary_file");
  assertEquals(h.calls.length, 1, "a binary file is not fetched");
});

Deno.test("drive.download stores the bytes and returns a private link", async () => {
  const h = harness((call) => {
    if (call.url.includes("alt=media")) return new Response(new TextEncoder().encode("PDF-BYTES"), { status: 200 });
    if (call.url.includes("/files/pdf-1?")) return json({ id: "pdf-1", name: "عقد.pdf", mimeType: "application/pdf" });
    return null;
  });
  const result = await runSkill("drive.download", { file_id: "pdf-1" }, h.ctx);
  assertEquals(result.ok, true, result.text);
  assertEquals(h.uploads.length, 1);
  assertEquals(h.uploads[0].filename, "عقد.pdf");
  assertEquals(h.uploads[0].mime, "application/pdf");
  assertStringIncludes(result.text, "https://files.example/");
  assertEquals((result.files ?? []).length, 1);
});

Deno.test("drive.download refuses in words when there is nowhere to store the file", async () => {
  const h = harness((call) => {
    if (call.url.includes("alt=media")) return new Response(new TextEncoder().encode("PDF-BYTES"), { status: 200 });
    if (call.url.includes("/files/pdf-1?")) return json({ id: "pdf-1", name: "عقد.pdf", mimeType: "application/pdf" });
    return null;
  }, { storage: false });
  const result = await runSkill("drive.download", { file_id: "pdf-1" }, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "no_storage");
});

// ---------------------------------------------------------------------------
// Shape: every skill declares its exact path and its tier, and none runs unconnected
// ---------------------------------------------------------------------------

Deno.test("every calendar and Drive skill declares an exact Google path and a tier", () => {
  const skills = [...CALENDAR_SKILLS, ...DRIVE_SKILLS];
  assertEquals(skills.length, 8);
  for (const skill of skills) {
    assert(skill.toolPath, `${skill.id} has no toolPath`);
    assert(/^(GET|POST) https:\/\/www\.googleapis\.com\/(calendar|drive)\/v3\//.test(skill.toolPath), `${skill.id}: ${skill.toolPath}`);
    assert(skill.notes, `${skill.id} has no notes`);
    if (skill.effect === "write") assertEquals(skill.requiresApproval, true, `${skill.id} must be approval-gated`);
    else assertEquals(skill.requiresApproval ?? false, false, `${skill.id} must not carry an approval step`);
  }
  const create = skills.find((skill) => skill.id === "calendar.create_event");
  assertEquals(create?.effect, "write");
  assertEquals(create?.requiresApproval, true);
});

Deno.test("the planner surface offers the calendar and Drive skills, and only the write is gated", () => {
  const tools = skillAgentTools();
  const mine = tools.filter((tool) => tool.name.startsWith("calendar.") || tool.name.startsWith("drive."));
  assertEquals(mine.length, 8);
  assertEquals(mine.filter((tool) => tool.requiresApproval === true).map((tool) => tool.name), ["calendar.create_event"]);
  assertEquals(SKILLS.some((skill) => skill.id === "calendar.create_event"), true);
});

Deno.test("a Google skill with no credential refuses instead of pretending", async () => {
  const h = harness(() => null, { token: false });
  const result = await runSkill("calendar.list_events", WINDOW, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "not_connected");
  assertEquals(h.calls.length, 0);
});

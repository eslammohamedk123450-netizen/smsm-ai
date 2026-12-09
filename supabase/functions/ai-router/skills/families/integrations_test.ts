// One test per calendar and Drive skill.
//
// The tests drive the real registry, the real runner and the real connected-account path. Only the
// network is stubbed, so the tool slug and the exact arguments each skill sends are asserted as
// they would leave the function, and the signed-in identity is the QA account.
//
// The Composio helpers call `fetch` themselves, so each harness installs its stub as the global
// fetch for the duration of the test; every test builds its own harness, and nothing here needs a
// real network. A test that reaches an unstubbed call throws instead of silently passing.
import { assert, assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { CALENDAR_SKILLS } from "./calendar.ts";
import { DRIVE_SKILLS } from "./drive.ts";
import { SKILLS, skillAgentTools } from "../registry.ts";
import { runSkill } from "../runner.ts";
import { runAgentLoop } from "../../agent/orchestrator.ts";
import { runWorkspaceTool } from "../lib/google_workspace.ts";
import type { SkillContext } from "../types.ts";

const QA_UID = "d3bf43e3-2032-4b96-90cf-e5328dff58e7";
const QA_EMAIL = "qa-test@smsm-ai.example";
const COMPOSIO_KEY = "qa-composio-key";
const COMPOSIO_HOST = "https://backend.composio.dev/api";

type Call = { url: string; method: string; body: string | null };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function connectedAccount(slug: string, index: number) {
  return { id: `ca-${slug}-${index}`, toolkit: { slug }, status: "ACTIVE", is_disabled: false };
}

interface HarnessOptions {
  /** How many active accounts the toolkit has. 0 means the person never connected it. */
  accounts?: number;
  storage?: boolean;
  /** false leaves the skill context without a database handle, as a misconfigured runtime would. */
  connectionService?: boolean;
}

type Handler = (args: Record<string, unknown>, call: Call) => unknown;

function harness(handlers: Record<string, Handler>, options: HarnessOptions = {}) {
  const calls: Call[] = [];
  const uploads: Array<{ filename: string; mime: string; bytes: number }> = [];
  const accounts = options.accounts ?? 1;
  const httpFetch = async (input: string | URL | Request, init: RequestInit = {}) => {
    const call: Call = {
      url: String(input),
      method: String(init.method ?? "GET").toUpperCase(),
      body: typeof init.body === "string" ? init.body : null,
    };
    calls.push(call);
    if (call.url.includes("/v3.1/connected_accounts")) {
      const slug = new URL(call.url).searchParams.get("toolkit_slugs") ?? "";
      return json({ items: Array.from({ length: accounts }, (_value, index) => connectedAccount(slug, index)) });
    }
    const match = /\/v3\.1\/tools\/execute\/([A-Z_]+)$/.exec(call.url);
    if (match) {
      const handler = handlers[match[1]];
      const args = call.body ? (JSON.parse(call.body).arguments ?? {}) : {};
      if (!handler) return json({ successful: false, error: `unexpected tool ${match[1]}` });
      return json({ successful: true, data: handler(args, call) });
    }
    return null;
  };
  // The connected-account helpers use the global fetch; this test file is its own process, and
  // each harness replaces the stub before the skill runs.
  (globalThis as unknown as { fetch: typeof fetch }).fetch = httpFetch as unknown as typeof fetch;
  const ctx = {
    supabase: options.connectionService === false
      ? {}
      : { rpc: async (name: string) => (name === "suly_service_get_composio_api_key" ? { data: COMPOSIO_KEY, error: null } : { data: null, error: { message: "unknown" } }) },
    userId: QA_UID,
    httpFetch,
    ...(options.storage === false
      ? {}
      : {
        upload: async ({ bytes, filename, mime }: { bytes: Uint8Array; filename: string; mime: string }) => {
          uploads.push({ filename, mime, bytes: bytes.byteLength });
          return { url: `https://files.example/${encodeURIComponent(filename)}`, path: `skills/${filename}` };
        },
      }),
  } as unknown as SkillContext;
  return { ctx, calls, uploads };
}

const WINDOW = { time_min: "2026-12-10T00:00:00+02:00", time_max: "2026-12-11T00:00:00+02:00" };

const EVENTS_PAYLOAD = {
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

const BUSY_PAYLOAD = {
  calendars: {
    primary: { busy: [{ start: "2026-12-10T10:00:00+02:00", end: "2026-12-10T11:00:00+02:00" }] },
  },
};

function executeCall(calls: Call[], slug: string): Call | undefined {
  return calls.find((call) => call.url.endsWith(`/v3.1/tools/execute/${slug}`));
}

function argsOf(call: Call): Record<string, unknown> {
  return JSON.parse(String(call.body)).arguments ?? {};
}

// ---------------------------------------------------------------------------
// Calendar
// ---------------------------------------------------------------------------

Deno.test("calendar.list_events asks his calendar for the window through the named tool", async () => {
  const h = harness({ GOOGLECALENDAR_EVENTS_LIST: () => EVENTS_PAYLOAD });
  const result = await runSkill("calendar.list_events", WINDOW, h.ctx);
  assertEquals(result.ok, true, result.text);
  const call = executeCall(h.calls, "GOOGLECALENDAR_EVENTS_LIST");
  assert(call, "the events tool must be the one called");
  const args = argsOf(call);
  assertEquals(args.timeMin, WINDOW.time_min);
  assertEquals(args.timeMax, WINDOW.time_max);
  assertEquals(args.singleEvents, true);
  assertEquals(args.orderBy, "startTime");
  assertEquals(args.calendarId, "primary");
  const data = result.data as { events: Array<{ id: string; title: string }> };
  assertEquals(data.events.length, 1);
  assertEquals(data.events[0].id, "evt-1");
  assertEquals(data.events[0].title, "Standup");
});

Deno.test("calendar.search_events sends the words as the tool query and keeps the window", async () => {
  const h = harness({ GOOGLECALENDAR_EVENTS_LIST: () => EVENTS_PAYLOAD });
  const result = await runSkill("calendar.search_events", { query: "standup", ...WINDOW }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const args = argsOf(executeCall(h.calls, "GOOGLECALENDAR_EVENTS_LIST")!);
  assertEquals(args.query, "standup");
  assertEquals(args.orderBy, undefined, "a keyword search keeps Google's own order");
  assertEquals(args.timeMin, WINDOW.time_min);
});

Deno.test("calendar.availability turns the busy blocks into the free time in the window", async () => {
  const h = harness({ GOOGLECALENDAR_FREE_BUSY_QUERY: () => BUSY_PAYLOAD });
  const result = await runSkill("calendar.availability", WINDOW, h.ctx);
  assertEquals(result.ok, true, result.text);
  const args = argsOf(executeCall(h.calls, "GOOGLECALENDAR_FREE_BUSY_QUERY")!);
  assertEquals(args.items, ["primary"]);
  assertEquals(args.timezone, "Africa/Cairo");
  const data = result.data as { busy: unknown[]; free: Array<{ start: string; end: string }> };
  assertEquals(data.busy.length, 1);
  assertEquals(data.free.length, 2);
  assertStringIncludes(result.text, "10:00");
});

Deno.test("calendar.propose_event proposes and never writes", async () => {
  const h = harness({ GOOGLECALENDAR_FREE_BUSY_QUERY: () => BUSY_PAYLOAD });
  const result = await runSkill("calendar.propose_event", {
    summary: "مراجعة",
    start: "2026-12-10T10:30:00+02:00",
    end: "2026-12-10T11:30:00+02:00",
  }, h.ctx);
  assertEquals(result.ok, true, result.text);
  assertEquals(h.calls.filter((call) => call.url.includes("/tools/execute/")).length, 1);
  assertEquals(executeCall(h.calls, "GOOGLECALENDAR_CREATE_EVENT"), undefined);
  const data = result.data as { proposal: { summary: string }; conflicts: unknown[] };
  assertEquals(data.proposal.summary, "مراجعة");
  assertEquals(data.conflicts.length, 1);
});

Deno.test("calendar.create_event refuses guests the person never named, and sends nothing", async () => {
  const h = harness({});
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
  const h = harness({ GOOGLECALENDAR_CREATE_EVENT: () => ({ id: "evt-new", htmlLink: "https://calendar.google.com/calendar/event?eid=evt-new" }) });
  const result = await runSkill("calendar.create_event", {
    summary: "مراجعة",
    start: "2026-12-10T10:30:00+02:00",
    end: "2026-12-10T11:30:00+02:00",
  }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const args = argsOf(executeCall(h.calls, "GOOGLECALENDAR_CREATE_EVENT")!);
  assertEquals(args.summary, "مراجعة");
  assertEquals(args.start_datetime, "2026-12-10T10:30:00+02:00");
  assertEquals(args.send_updates, "none", "Composio defaults to emailing everyone; we never do");
  assertEquals(args.create_meeting_room, false);
  assertEquals(args.attendees, undefined);
  assertEquals((result.data as { event_id: string }).event_id, "evt-new");
});

Deno.test("calendar.create_event invites the guests he named, and only when he approved them", async () => {
  const h = harness({ GOOGLECALENDAR_CREATE_EVENT: () => ({ id: "evt-new" }) });
  const result = await runSkill("calendar.create_event", {
    summary: "مراجعة",
    start: "2026-12-10T10:30:00+02:00",
    end: "2026-12-10T11:30:00+02:00",
    attendees: [QA_EMAIL],
    attendees_approved_by_user: true,
  }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const args = argsOf(executeCall(h.calls, "GOOGLECALENDAR_CREATE_EVENT")!);
  assertEquals(args.attendees, [QA_EMAIL]);
  assertEquals(args.send_updates, "none", "naming a guest is not asking for an email");
});

Deno.test("calendar.update_event replaces the whole event through the named tool", async () => {
  const h = harness({ GOOGLECALENDAR_UPDATE_EVENT: () => ({ id: "evt-1" }) });
  const result = await runSkill("calendar.update_event", {
    event_id: "evt-1",
    summary: "مراجعة (متأخرة)",
    start: "2026-12-10T11:00:00+02:00",
    end: "2026-12-10T12:00:00+02:00",
  }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const args = argsOf(executeCall(h.calls, "GOOGLECALENDAR_UPDATE_EVENT")!);
  assertEquals(args.event_id, "evt-1");
  assertEquals(args.summary, "مراجعة (متأخرة)");
  assertEquals(args.start_datetime, "2026-12-10T11:00:00+02:00");
  assertEquals(args.send_updates, "none");
  assertEquals((result.data as { event_id: string }).event_id, "evt-1");
});

Deno.test("calendar.update_event refuses to run without the event it is supposed to change", async () => {
  const h = harness({});
  const result = await runSkill("calendar.update_event", {
    summary: "مراجعة",
    start: "2026-12-10T11:00:00+02:00",
    end: "2026-12-10T12:00:00+02:00",
  }, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "no_event");
  assertEquals(h.calls.length, 0);
});

Deno.test("calendar.delete_event deletes the named event without emailing guests", async () => {
  const h = harness({ GOOGLECALENDAR_DELETE_EVENT: () => ({ deleted: true }) });
  const result = await runSkill("calendar.delete_event", { event_id: "evt-1" }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const args = argsOf(executeCall(h.calls, "GOOGLECALENDAR_DELETE_EVENT")!);
  assertEquals(args.event_id, "evt-1");
  assertEquals(args.calendar_id, "primary");
  assertEquals(args.send_updates, "none");
});

Deno.test("the agent loop stops every calendar write until the person approves it", async () => {
  for (const tool of ["calendar.create_event", "calendar.update_event", "calendar.delete_event"]) {
    let executions = 0;
    const result = await runAgentLoop({
      messages: [{ role: "user", content: "عدّل ميعاد المراجعة" }],
      tools: skillAgentTools(),
      plan: async () => ({
        action: "tool" as const,
        tool,
        input: { event_id: "evt-1", summary: "مراجعة", start: "2026-12-10T11:00:00+02:00", end: "2026-12-10T12:00:00+02:00" },
      }),
      execute: async () => { executions += 1; return { ok: true }; },
    });
    assertEquals(result.status, "needs_confirmation", tool);
    assertEquals((result as { tool?: string }).tool, tool);
    assertEquals(executions, 0, `${tool} must not run before approval`);
  }
});

// ---------------------------------------------------------------------------
// Drive
// ---------------------------------------------------------------------------

const FILES_PAYLOAD = {
  files: [{
    id: "file-1",
    name: "خطة.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    modifiedTime: "2026-12-01T10:00:00.000Z",
    webViewLink: "https://drive.google.com/file/d/file-1/view",
  }],
};

Deno.test("drive.search asks his Drive for matching files only", async () => {
  const h = harness({ GOOGLEDRIVE_FIND_FILE: () => FILES_PAYLOAD });
  const result = await runSkill("drive.search", { query: "خطة" }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const args = argsOf(executeCall(h.calls, "GOOGLEDRIVE_FIND_FILE")!);
  assertEquals(args.q, "trashed = false and fullText contains 'خطة'");
  assertEquals(args.orderBy, undefined, "Drive rejects sorting alongside a full-text query");
  const data = result.data as { files: Array<{ id: string; name: string }> };
  assertEquals(data.files[0].id, "file-1");
  assertEquals(data.files[0].name, "خطة.docx");
});

Deno.test("drive.search escapes a quote instead of sending a broken query", async () => {
  const h = harness({ GOOGLEDRIVE_FIND_FILE: () => ({ files: [] }) });
  await runSkill("drive.search", { query: "O'Brien" }, h.ctx);
  const args = argsOf(executeCall(h.calls, "GOOGLEDRIVE_FIND_FILE")!);
  assertEquals(args.q, "trashed = false and fullText contains 'O\\'Brien'");
});

Deno.test("drive.read_file exports a Google Doc as text", async () => {
  const h = harness({
    GOOGLEDRIVE_GET_FILE_METADATA: () => ({ id: "doc-1", name: "محضر", mimeType: "application/vnd.google-apps.document" }),
    GOOGLEDRIVE_EXPORT_GOOGLE_WORKSPACE_FILE: () => ({ exported_file_content: "محضر الاجتماع\nقرار أول" }),
  });
  const result = await runSkill("drive.read_file", { file_id: "doc-1" }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const meta = argsOf(executeCall(h.calls, "GOOGLEDRIVE_GET_FILE_METADATA")!);
  assertEquals(meta.fileId, "doc-1");
  const exported = argsOf(executeCall(h.calls, "GOOGLEDRIVE_EXPORT_GOOGLE_WORKSPACE_FILE")!);
  assertEquals(exported.mimeType, "text/plain");
  assertStringIncludes(result.text, "محضر الاجتماع");
});

Deno.test("drive.read_file refuses a binary file and points at the download skill", async () => {
  const h = harness({
    GOOGLEDRIVE_GET_FILE_METADATA: () => ({ id: "bin-1", name: "صورة.png", mimeType: "image/png" }),
  });
  const result = await runSkill("drive.read_file", { file_id: "bin-1" }, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "binary_file");
  assertEquals(h.calls.filter((call) => call.url.includes("/tools/execute/")).length, 1, "only the metadata call");
});

Deno.test("drive.download stores the bytes and returns a private link", async () => {
  const h = harness({
    GOOGLEDRIVE_GET_FILE_METADATA: () => ({ id: "pdf-1", name: "عقد.pdf", mimeType: "application/pdf" }),
    GOOGLEDRIVE_DOWNLOAD_FILE: () => ({ downloaded_file_content: btoa("PDF-BYTES") }),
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
  const h = harness({
    GOOGLEDRIVE_GET_FILE_METADATA: () => ({ id: "pdf-1", name: "عقد.pdf", mimeType: "application/pdf" }),
    GOOGLEDRIVE_DOWNLOAD_FILE: () => ({ downloaded_file_content: btoa("PDF-BYTES") }),
  }, { storage: false });
  const result = await runSkill("drive.download", { file_id: "pdf-1" }, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "no_storage");
});

// ---------------------------------------------------------------------------
// The connected-account shape: his account or nothing
// ---------------------------------------------------------------------------

Deno.test("every calendar and Drive skill declares a named tool slug and a tier", () => {
  const skills = [...CALENDAR_SKILLS, ...DRIVE_SKILLS];
  assertEquals(skills.length, 19);
  const tiers = { act: 0, approve: 0, hand_back: 0 };
  for (const skill of skills) {
    assert(skill.notes, `${skill.id} has no notes`);
    assert(skill.tier, `${skill.id} has no tier`);
    tiers[skill.tier] += 1;
    if (skill.tier === "hand_back") {
      // A hand_back skill runs nothing, so it must not name a tool to run.
      assertEquals(skill.toolPath, undefined, `${skill.id} hands back and must not name a tool`);
      assertEquals(skill.effect, "read", skill.id);
      assertEquals(skill.requiresApproval ?? false, false, skill.id);
      continue;
    }
    assert(skill.toolPath, `${skill.id} has no toolPath`);
    assert(/^composio:GOOGLE(CALENDAR|DRIVE)_[A-Z_]+$/.test(skill.toolPath), `${skill.id}: ${skill.toolPath}`);
    if (skill.effect === "write") assertEquals(skill.requiresApproval, true, `${skill.id} must be approval-gated`);
    else assertEquals(skill.requiresApproval ?? false, false, `${skill.id} must not carry an approval step`);
  }
  assertEquals(tiers, { act: 12, approve: 3, hand_back: 4 });
  const writes = skills.filter((skill) => skill.effect === "write").map((skill) => skill.id).sort();
  assertEquals(writes, ["calendar.create_event", "calendar.delete_event", "calendar.update_event"]);
});

Deno.test("the four calendar and Drive hand_back skills return steps and call nothing", async () => {
  const cases: Array<[string, Record<string, unknown>]> = [
    ["calendar.share_calendar", { person: "sara@example.org", level: "يقرأ بس" }],
    ["calendar.delete_calendar", { calendar_name: "تقويم العمل" }],
    ["drive.share_file", { file_name: "خطة.docx", person: "sara@example.org", role: "يشوف بس" }],
    ["drive.delete_file", { file_name: "خطة.docx" }],
  ];
  for (const [id, input] of cases) {
    const h = harness({});
    const result = await runSkill(id, input, h.ctx);
    assertEquals(result.ok, true, `${id}: ${result.text}`);
    assertEquals(h.calls.length, 0, `${id} must not reach the network`);
    assertStringIncludes(result.text, "ما ");
    assertEquals((result.data as { handoff: boolean }).handoff, true, id);
  }
});

Deno.test("the planner surface offers the nineteen skills, and only the three writes are gated", () => {
  const tools = skillAgentTools();
  const mine = tools.filter((tool) => tool.name.startsWith("calendar.") || tool.name.startsWith("drive."));
  assertEquals(mine.length, 19);
  assertEquals(
    mine.filter((tool) => tool.requiresApproval === true).map((tool) => tool.name).sort(),
    ["calendar.create_event", "calendar.delete_event", "calendar.update_event"],
  );
  assertEquals(SKILLS.some((skill) => skill.id === "calendar.delete_event"), true);
});

Deno.test("a calendar skill refuses when his account is not connected, and calls no tool", async () => {
  const h = harness({}, { accounts: 0 });
  const result = await runSkill("calendar.list_events", WINDOW, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "not_connected");
  assertStringIncludes(result.text, "اربط");
  assertEquals(h.calls.filter((call) => call.url.includes("/tools/execute/")).length, 0);
});

Deno.test("a Drive skill refuses when his account is not connected, and calls no tool", async () => {
  const h = harness({}, { accounts: 0 });
  const result = await runSkill("drive.search", { query: "عقد" }, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "not_connected");
  assertEquals(h.calls.filter((call) => call.url.includes("/tools/execute/")).length, 0);
});

Deno.test("two connected accounts refuse rather than guessing which calendar is his", async () => {
  const h = harness({}, { accounts: 2 });
  const result = await runSkill("calendar.create_event", {
    summary: "مراجعة",
    start: "2026-12-10T10:30:00+02:00",
    end: "2026-12-10T11:30:00+02:00",
  }, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "ambiguous_account");
  assertEquals(h.calls.filter((call) => call.url.includes("/tools/execute/")).length, 0);
});

Deno.test("a tool outside the reviewed list cannot be reached, and no call leaves the function", async () => {
  const h = harness({ GOOGLECALENDAR_ACL_DELETE: () => ({ ok: true }) });
  let refusal: unknown = null;
  try {
    await runWorkspaceTool(h.ctx as never, "googlecalendar", "GOOGLECALENDAR_ACL_DELETE", { calendarId: "primary" });
  } catch (error) {
    refusal = error;
  }
  assertEquals(refusal instanceof Error, true);
  assertEquals((refusal as Error).message, "tool_not_allowed");
  assertEquals(h.calls.filter((call) => call.url.includes("/tools/execute/")).length, 0);
});

Deno.test("every Google call goes to the connected-account service, never a shared deployment token", async () => {
  const h = harness({
    GOOGLECALENDAR_EVENTS_LIST: () => EVENTS_PAYLOAD,
    GOOGLEDRIVE_FIND_FILE: () => FILES_PAYLOAD,
  });
  await runSkill("calendar.list_events", WINDOW, h.ctx);
  await runSkill("drive.search", { query: "عقد" }, h.ctx);
  assert(h.calls.length > 0);
  for (const call of h.calls) {
    assert(call.url.startsWith(COMPOSIO_HOST), `unexpected host in ${call.url}`);
  }
});

const SERIES_PAYLOAD = {
  items: [{
    id: "series-1",
    summary: "مراجعة أسبوعية",
    start: { dateTime: "2026-12-10T09:00:00+02:00" },
    end: { dateTime: "2026-12-10T10:00:00+02:00" },
    recurrence: ["RRULE:FREQ=WEEKLY;BYDAY=TH"],
  }],
};

const METADATA_PAYLOAD = {
  id: "doc-1",
  name: "محضر",
  mimeType: "application/vnd.google-apps.document",
  createdTime: "2026-12-01T09:00:00Z",
  modifiedTime: "2026-12-02T09:00:00Z",
  webViewLink: "https://docs.example/doc-1",
  shared: false,
  owners: [{ displayName: "سمسم" }],
};

Deno.test("calendar.recurring_events asks for the series itself, not one event per day", async () => {
  const h = harness({ GOOGLECALENDAR_EVENTS_LIST: () => SERIES_PAYLOAD });
  const result = await runSkill("calendar.recurring_events", WINDOW, h.ctx);
  assertEquals(result.ok, true, result.text);
  const args = argsOf(executeCall(h.calls, "GOOGLECALENDAR_EVENTS_LIST")!);
  assertEquals(args.singleEvents, false, "expanding the series would hide the repetition this skill reports");
  assertEquals(args.orderBy, undefined, "Google refuses orderBy unless the series is expanded");
  assertEquals(args.timeMin, WINDOW.time_min);
  assertStringIncludes(result.text, "كل أسبوع");
  assertEquals((result.data as { recurring: number }).recurring, 1);
});

Deno.test("calendar.free_busy asks about every calendar he named, in one query", async () => {
  const h = harness({ GOOGLECALENDAR_FREE_BUSY_QUERY: () => BUSY_PAYLOAD });
  const result = await runSkill("calendar.free_busy", {
    ...WINDOW,
    calendars: ["primary", "work@example.com"],
  }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const args = argsOf(executeCall(h.calls, "GOOGLECALENDAR_FREE_BUSY_QUERY")!);
  assertEquals(args.items, ["primary", "work@example.com"]);
  assertEquals(args.timezone, "Africa/Cairo");
  assertEquals((result.data as { calendars: string[] }).calendars.length, 2);
});

Deno.test("calendar.free_busy refuses rather than quietly leaving a calendar out", async () => {
  const h = harness({});
  const many = Array.from({ length: 11 }, (_value, index) => `cal-${index}@example.com`);
  const result = await runSkill("calendar.free_busy", { ...WINDOW, calendars: many }, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "too_many_calendars");
  assertEquals(h.calls.length, 0, "a refused request must not reach the network");
});

Deno.test("drive.search_content looks inside documents and never only at names", async () => {
  const h = harness({ GOOGLEDRIVE_FIND_FILE: () => FILES_PAYLOAD });
  const result = await runSkill("drive.search_content", { query: "العقد" }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const args = argsOf(executeCall(h.calls, "GOOGLEDRIVE_FIND_FILE")!);
  const q = String(args.q);
  assertStringIncludes(q, "fullText contains 'العقد'");
  assertStringIncludes(q, "application/vnd.google-apps.document");
  assertStringIncludes(q, "trashed = false");
  assertEquals(args.orderBy, undefined);
  assertEquals((result.data as { files: unknown[] }).files.length, 1);
});

Deno.test("drive.folder_tree stops at four levels however deep the request is", async () => {
  let counter = 0;
  const h = harness({
    GOOGLEDRIVE_FIND_FILE: () => {
      counter += 1;
      return { files: [{ id: `folder-${counter}`, name: `مجلد ${counter}`, mimeType: "application/vnd.google-apps.folder" }] };
    },
  });
  const result = await runSkill("drive.folder_tree", { folder_id: "root", depth: 9 }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const calls = h.calls.filter((call) => call.url.endsWith("/v3.1/tools/execute/GOOGLEDRIVE_FIND_FILE"));
  assertEquals(calls.length, 4, "four levels, one call each");
  assertEquals((result.data as { depth: number }).depth, 4);
  assertEquals(argsOf(calls[0]).q, "'root' in parents and trashed = false");
});

Deno.test("drive.file_metadata reads a fixed field list and never the sharing permissions", async () => {
  const h = harness({ GOOGLEDRIVE_GET_FILE_METADATA: () => METADATA_PAYLOAD });
  const result = await runSkill("drive.file_metadata", { file_id: "doc-1" }, h.ctx);
  assertEquals(result.ok, true, result.text);
  const args = argsOf(executeCall(h.calls, "GOOGLEDRIVE_GET_FILE_METADATA")!);
  assertStringIncludes(String(args.fields), "webViewLink");
  assertEquals(String(args.fields).includes("permissions"), false, "the sharing ACL is not this skill's business");
  assertStringIncludes(result.text, "سمسم");
});

Deno.test("drive.file_metadata refuses without the file it is supposed to describe", async () => {
  const h = harness({});
  const result = await runSkill("drive.file_metadata", {}, h.ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "no_file");
  assertEquals(h.calls.length, 0);
});

// ---------------------------------------------------------------------------
// The connected-account shape: his account or nothing
// ---------------------------------------------------------------------------

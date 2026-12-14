import {
  cairoClock,
  reportRequestId,
  claimDailyReport,
  deliverToAppChat,
  reportWindowOpen,
  sendCompanyReport,
} from "./report_delivery.ts";
import type { DailyReport } from "./report.ts";
import type { Company } from "./types.ts";

/**
 * The delivery half of the 8pm report. The claim is the part worth testing
 * hard: the scheduler fires every few minutes, so a claim that is not really a
 * claim means the same report twice, and a person who gets the same report
 * twice stops opening it.
 */

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

type Row = Record<string, unknown>;

/** A small in-memory Supabase, enough for the calls this module makes. */
function fakeClient(options: { failMessageWrite?: boolean } = {}) {
  const tables: Record<string, Row[]> = { company_reports: [], suly_messages: [], suly_conversations: [] };
  const state = { reports: tables.company_reports, messages: tables.suly_messages, conversations: tables.suly_conversations };
  let sequence = 0;
  const nextId = () => `id-${++sequence}`;

  const matches = (row: Row, filters: Array<[string, unknown]>) => filters.every(([column, value]) => row[column] === value);

  const builder = (table: string) => {
    const filters: Array<[string, unknown]> = [];
    let action: { kind: "select" | "insert" | "upsert" | "update" | "delete"; values?: Row; onConflict?: string } = { kind: "select" };
    const resolve = (): { data: unknown; error: unknown } => {
      const rows = tables[table] ?? [];
      if (action.kind === "insert" || action.kind === "upsert") {
        const values = { ...(action.values ?? {}) };
        if (action.kind === "upsert") {
          const keys = String(action.onConflict ?? "id").split(",").map((key) => key.trim());
          const existing = rows.find((row) => keys.every((key) => row[key] === values[key]));
          if (existing) return { data: null, error: null };
        }
        if (table === "suly_messages" && values.request_id !== undefined) {
          if (options.failMessageWrite) return { data: null, error: { message: "insert failed" } };
          if (rows.some((row) => row.request_id === values.request_id)) {
            return { data: null, error: { message: "duplicate key value violates unique constraint" } };
          }
        }
        const row = { id: nextId(), ...values };
        rows.push(row);
        return { data: row, error: null };
      }
      if (action.kind === "update") {
        for (const row of rows) if (matches(row, filters)) Object.assign(row, action.values ?? {});
        return { data: null, error: null };
      }
      if (action.kind === "delete") {
        const kept = rows.filter((row) => !matches(row, filters));
        tables[table] = kept;
        if (table === "company_reports") state.reports = kept;
        return { data: null, error: null };
      }
      return { data: rows.filter((row) => matches(row, filters)), error: null };
    };

    const api: any = {
      select: () => api,
      insert: (values: Row) => { action = { kind: "insert", values }; return api; },
      upsert: (values: Row, opts?: { onConflict?: string }) => { action = { kind: "upsert", values, onConflict: opts?.onConflict }; return api; },
      update: (values: Row) => { action = { kind: "update", values }; return api; },
      delete: () => { action = { kind: "delete" }; return api; },
      eq: (column: string, value: unknown) => { filters.push([column, value]); return api; },
      limit: () => api,
      maybeSingle: () => {
        const result = resolve();
        const rows = result.data as Row[] | null;
        return Promise.resolve({ data: Array.isArray(rows) ? (rows[0] ?? null) : rows, error: result.error });
      },
      single: () => {
        const result = resolve();
        const rows = result.data as Row[] | null;
        const row = Array.isArray(rows) ? (rows[0] ?? null) : rows;
        return Promise.resolve({ data: row, error: row ? result.error : (result.error ?? { message: "no rows" }) });
      },
      then: (onFulfilled: (value: unknown) => unknown) => Promise.resolve(resolve()).then(onFulfilled),
    };
    return api;
  };

  return { client: { from: (table: string) => builder(table) }, state };
}

const company: Company = {
  id: "company-1",
  name: "بيت القهوة",
  field: "كافيه ومحمصة",
  sector: "food",
  createdAt: "2026-12-13T06:00:00.000Z",
  manager: { name: "ماهر", owns: "بيوزع الشغل على الأقسام.", persona: "ماهر، مدير بيت القهوة." },
  reviewer: { name: "ليلى", owns: "بتقرأ التسليم قبل ما يوصله.", persona: "ليلى، المراجعة في بيت القهوة." },
  coordinator: { name: "سيف", owns: "بيمنع إن اتنين يكتبوا نفس الحاجة.", persona: "سيف، المنسق في بيت القهوة." },
  departments: [],
};

function report(overrides: Partial<DailyReport> = {}): DailyReport {
  return {
    day: "2026-12-13",
    title: "تقرير الشركة · 2026-12-13",
    headline: "النهاردة 1 أمر، 1 خلص.",
    text: "تقرير الشركة · 2026-12-13\nالنهاردة 1 أمر، 1 خلص.",
    needsHim: [],
    shortened: false,
    capped: false,
    ...overrides,
  };
}

Deno.test("the report goes at 8pm in Cairo, and nowhere else", () => {
  // Cairo is UTC+2 in December.
  assert(reportWindowOpen(new Date("2026-12-13T18:00:00.000Z")), "20:00 Cairo was closed");
  assert(reportWindowOpen(new Date("2026-12-13T18:29:00.000Z")), "20:29 Cairo was closed");
  assert(!reportWindowOpen(new Date("2026-12-13T17:59:00.000Z")), "19:59 Cairo was open");
  assert(!reportWindowOpen(new Date("2026-12-13T18:30:00.000Z")), "20:30 Cairo was open");
  assert(!reportWindowOpen(new Date("2026-12-13T06:00:00.000Z")), "08:00 Cairo was open");
  const clock = cairoClock(new Date("2026-12-13T18:05:00.000Z"));
  assert(clock.hour === 20 && clock.minute === 5, `wrong Cairo clock: ${clock.hour}:${clock.minute}`);
  assert(clock.day === "2026-12-13", `wrong Cairo day: ${clock.day}`);
});

Deno.test("the first send takes the claim, and the second one does not", async () => {
  const { client } = fakeClient();
  const first = await claimDailyReport(client, { companyId: "company-1", userId: "user-1", day: "2026-12-13" });
  assert(typeof first === "string" && first, "the first claim was refused");
  const second = await claimDailyReport(client, { companyId: "company-1", userId: "user-1", day: "2026-12-13" });
  assert(second === null, "a second claim was granted for the same company and day");
  const otherDay = await claimDailyReport(client, { companyId: "company-1", userId: "user-1", day: "2026-12-14" });
  assert(typeof otherDay === "string", "the next day's claim was refused");
});

Deno.test("the same day is sent once, however many times the scheduler ticks", async () => {
  const { client, state } = fakeClient();
  const input = { company, userId: "user-1", report: report() };
  const first = await sendCompanyReport(client, input);
  assert(first.sent, `the first send failed: ${first.reason}`);
  assert(state.messages.length === 1, `expected one message, got ${state.messages.length}`);
  assert(state.messages[0].content === input.report.text, "the message is not the report");
  assert(state.messages[0].role === "assistant", "the report was written as someone else's message");

  for (let tick = 0; tick < 3; tick += 1) {
    const again = await sendCompanyReport(client, input);
    assert(!again.sent && again.reason === "already_claimed", `a later tick sent again: ${again.reason}`);
  }
  assert(state.messages.length === 1, `the day was sent ${state.messages.length} times`);
  assert(state.reports[0].app_delivered === true, "the claim does not record that the app got it");
  assert(typeof state.reports[0].sent_at === "string", "the claim has no send time");
});

Deno.test("the report lives in one conversation, made once and reused", async () => {
  const { client, state } = fakeClient();
  await sendCompanyReport(client, { company, userId: "user-1", report: report() });
  await sendCompanyReport(client, { company, userId: "user-1", report: report({ day: "2026-12-14" }) });
  assert(state.conversations.length === 1, `expected one conversation, got ${state.conversations.length}`);
  assert(state.messages.length === 2, `expected two messages, got ${state.messages.length}`);
  assert(state.messages.every((message) => message.conversation_id === state.conversations[0].id), "a report landed in another conversation");
});

Deno.test("when nothing was delivered the claim is given back, so a later tick can try", async () => {
  const { client, state } = fakeClient({ failMessageWrite: true });
  const first = await sendCompanyReport(client, { company, userId: "user-1", report: report() });
  assert(!first.sent, "a report that was never delivered reported success");
  assert(state.reports.length === 0, "the claim was kept after nothing was delivered");

  const working = fakeClient();
  const second = await sendCompanyReport(working.client, { company, userId: "user-1", report: report() });
  assert(second.sent, `the retry did not send: ${second.reason}`);
});

Deno.test("Telegram carries the same words as the app chat, and a failure there does not stop the app", async () => {
  const { client, state } = fakeClient();
  const sent: string[] = [];
  const result = await sendCompanyReport(client, {
    company,
    userId: "user-1",
    report: report(),
    telegram: async (input) => { sent.push(input.text); return { delivered: true }; },
  });
  assert(result.sent && result.telegram.delivered, "the telegram send did not happen");
  assert(sent.length === 1 && sent[0] === report().text, "telegram got different words from the app chat");
  assert(state.messages.length === 1, "the app chat did not get the report");

  const failing = fakeClient();
  const withBrokenTelegram = await sendCompanyReport(failing.client, {
    company,
    userId: "user-1",
    report: report(),
    telegram: async () => ({ delivered: false, reason: "not_linked" }),
  });
  assert(withBrokenTelegram.sent && withBrokenTelegram.app.delivered, "a missing Telegram link blocked the app chat");
  assert(withBrokenTelegram.telegram.reason === "not_linked", "the reason Telegram did not get it was not recorded");
});

Deno.test("a message written by an earlier attempt is not written a second time", async () => {
  const { client, state } = fakeClient();
  await deliverToAppChat(client, { userId: "user-1", companyId: "company-1", day: "2026-12-13", title: "الشركة · بيت القهوة", text: report().text });
  const again = await deliverToAppChat(client, { userId: "user-1", companyId: "company-1", day: "2026-12-13", title: "الشركة · بيت القهوة", text: report().text });
  assert(again.delivered && again.reason === "already_sent", `second write was not recognised: ${again.reason}`);
  assert(state.messages.length === 1, `the app chat got ${state.messages.length} copies`);
});

Deno.test("a tick that lost the claim does not read the day at all", async () => {
  const { client } = fakeClient();
  // The same clock for both calls, as the scheduler passes: the day a report is
  // built for and the day it is claimed under must come from one source.
  const now = new Date("2026-12-13T18:00:00.000Z");
  await sendCompanyReport(client, { company, userId: "user-1", report: report(), now });
  let built = 0;
  const second = await sendCompanyReport(client, {
    company,
    userId: "user-1",
    now,
    buildReport: async () => { built += 1; return report(); },
  });
  assert(!second.sent && second.reason === "already_claimed", `a losing tick sent: ${second.reason}`);
  assert(built === 0, `a losing tick read the day ${built} time(s)`);
});

Deno.test("a report that cannot be built gives the claim back", async () => {
  const { client, state } = fakeClient();
  const result = await sendCompanyReport(client, {
    company,
    userId: "user-1",
    buildReport: async () => { throw new Error("the day book could not be read"); },
  });
  assert(!result.sent && String(result.reason).startsWith("build_failed"), `wrong reason: ${result.reason}`);
  assert(state.reports.length === 0, "a failed build kept the day's claim, so the report would never go out");
});

Deno.test("the report id is a uuid, the same for a company and day and different across days", async () => {
  const one = await reportRequestId("company-1", "2026-12-13");
  const same = await reportRequestId("company-1", "2026-12-13");
  const otherDay = await reportRequestId("company-1", "2026-12-14");
  const otherCompany = await reportRequestId("company-2", "2026-12-13");
  assert(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(one), `not a version 5 uuid: ${one}`);
  assert(one === same, "the same company and day produced two ids, so the second copy would be allowed");
  assert(one !== otherDay && one !== otherCompany, "a different day or company reused the id");
});

Deno.test("the idempotency id reaches the message table as a uuid, never as the readable string", async () => {
  const { client, state } = fakeClient();
  await deliverToAppChat(client, { userId: "user-1", companyId: "company-1", day: "2026-12-13", title: "الشركة · بيت القهوة", text: report().text });
  const written = String(state.messages[0].request_id ?? "");
  assert(/^[0-9a-f-]{36}$/.test(written), `request_id is not a uuid: ${written}`);
  assert(written === await reportRequestId("company-1", "2026-12-13"), "the written id is not the day's report id");
});

Deno.test("the builder is told the day that was claimed, so the two cannot split", async () => {
  const { client, state } = fakeClient();
  const now = new Date("2026-12-13T18:00:00.000Z");
  let asked = "";
  const result = await sendCompanyReport(client, {
    company,
    userId: "user-1",
    now,
    buildReport: async (day) => { asked = day; return report({ day }); },
  });
  assert(result.sent, `the send failed: ${result.reason}`);
  assert(asked === "2026-12-13", `the builder was asked for ${asked}`);
  assert(String(state.reports[0].day) === asked, `claimed ${String(state.reports[0].day)} and built ${asked}`);
});

Deno.test("a report for another day is refused before anything is claimed", async () => {
  const { client, state } = fakeClient();
  const result = await sendCompanyReport(client, {
    company,
    userId: "user-1",
    day: "2026-12-14",
    report: report({ day: "2026-12-13" }),
  });
  assert(!result.sent && result.reason === "day_mismatch", `wrong outcome: ${result.reason}`);
  assert(state.reports.length === 0, "a mismatched report still took the day's claim");
  assert(state.messages.length === 0, "a mismatched report was still sent");
});

Deno.test("a builder that returns another day is not sent under the claimed one", async () => {
  const { client, state } = fakeClient();
  const result = await sendCompanyReport(client, {
    company,
    userId: "user-1",
    now: new Date("2026-12-13T18:00:00.000Z"),
    buildReport: async () => report({ day: "2026-12-20" }),
  });
  assert(!result.sent && result.reason === "day_mismatch", `wrong outcome: ${result.reason}`);
  assert(state.messages.length === 0, "the wrong day's message was sent");
  assert(state.reports.length === 0, "the claim was kept after a mismatched build");
});

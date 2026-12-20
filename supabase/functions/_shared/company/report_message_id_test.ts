// The 8pm report records the message Telegram accepted, by Telegram's own id.
//
// Measured 20 Dec: `company_reports` said `telegram_delivered = true` for 16, 17 and 18 December and
// nothing could point at any of those messages. The verdict came from `deliverMessage`, which threw
// the send response away, so a delivery claim could never be checked afterwards. These tests pin the
// id to the send response and to the row: accepted with an id, accepted without one, and not sent.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { deliverMessage, type TelegramDeliveryClient } from "../telegram_delivery.ts";
import { sendCompanyReport } from "./report_delivery.ts";
import type { DailyReport } from "./report.ts";
import type { Company } from "./types.ts";

const userId = "123e4567-e89b-42d3-a456-426614174000";

function linkedClient(): TelegramDeliveryClient {
  return {
    from(table: string) {
      const rows = table === "telegram_links" ? [{ telegram_user_id: 555 }] : [{ telegram_chat_id: 777 }];
      return { select: () => ({ eq: () => ({ limit: () => Promise.resolve({ data: rows }) }) }) };
    },
  };
}

Deno.test("the send response's message id is returned with the verdict", async () => {
  const accepted = await deliverMessage(
    {
      supabase: linkedClient(),
      botToken: "token",
      apiBase: "https://api.telegram.test",
      fetchImpl: async () => Response.json({ ok: true, result: { message_id: 4242, chat: { id: 777 } } }),
    },
    { userId, text: "تقرير" },
  );
  assertEquals(accepted.delivered, true);
  assertEquals(accepted.messageId, 4242);
});

Deno.test("an accepted message with an unreadable body is still accepted, with no id", async () => {
  const accepted = await deliverMessage(
    {
      supabase: linkedClient(),
      botToken: "token",
      apiBase: "https://api.telegram.test",
      fetchImpl: async () => new Response("not json", { status: 200 }),
    },
    { userId, text: "تقرير" },
  );
  assertEquals(accepted.delivered, true);
  assertEquals(accepted.messageId, undefined);
});

/** The tables this path touches, in memory. */
function fakeClient() {
  const rows: Record<string, Array<Record<string, unknown>>> = { company_reports: [], suly_messages: [], suly_conversations: [] };
  let sequence = 0;
  const builder = (table: string) => {
    const filters: Array<[string, unknown]> = [];
    let action: { kind: "select" | "insert" | "upsert" | "update"; values?: Record<string, unknown> } = { kind: "select" };
    const resolve = () => {
      const all = rows[table] ?? [];
      if (action.kind === "insert" || action.kind === "upsert") {
        if (action.kind === "upsert" && all.some((row) => row.company_id === action.values?.company_id && row.day === action.values?.day)) {
          return { data: null, error: null };
        }
        const row = { id: `id-${++sequence}`, ...(action.values ?? {}) };
        all.push(row);
        return { data: row, error: null };
      }
      if (action.kind === "update") {
        for (const row of all) if (filters.every(([column, value]) => row[column] === value)) Object.assign(row, action.values ?? {});
        return { data: null, error: null };
      }
      return { data: all.filter((row) => filters.every(([column, value]) => row[column] === value)), error: null };
    };
    const api: any = {
      select: () => api,
      insert: (values: Record<string, unknown>) => { action = { kind: "insert", values }; return api; },
      upsert: (values: Record<string, unknown>) => { action = { kind: "upsert", values }; return api; },
      update: (values: Record<string, unknown>) => { action = { kind: "update", values }; return api; },
      eq: (column: string, value: unknown) => { filters.push([column, value]); return api; },
      limit: () => api,
      maybeSingle: () => { const result = resolve(); const data = result.data as Array<Record<string, unknown>> | null; return Promise.resolve({ data: Array.isArray(data) ? (data[0] ?? null) : data, error: result.error }); },
      single: () => api.maybeSingle(),
      then: (onFulfilled: (value: unknown) => unknown) => Promise.resolve(resolve()).then(onFulfilled),
    };
    return api;
  };
  return { client: { from: (table: string) => builder(table) }, rows };
}

const company: Company = {
  id: "company-1",
  name: "بيت القهوة",
  field: "كافيه ومحمصة",
  sector: "food",
  createdAt: "2026-12-13T06:00:00.000Z",
  manager: { name: "ماهر", owns: "بيوزع الشغل.", persona: "ماهر، مدير." },
  reviewer: { name: "ليلى", owns: "بتقرأ التسليم.", persona: "ليلى، مراجعة." },
  coordinator: { name: "سيف", owns: "بيمنع التكرار.", persona: "سيف، منسق." },
  departments: [],
};

const report: DailyReport = {
  day: "2026-12-20",
  title: "تقرير الشركة · 2026-12-20",
  headline: "النهاردة أمر واحد.",
  text: "تقرير الشركة · 2026-12-20\nالنهاردة أمر واحد.",
  needsHim: [],
  shortened: false,
  capped: false,
};

Deno.test("the report row carries the id Telegram returned", async () => {
  const { client, rows } = fakeClient();
  const result = await sendCompanyReport(client, {
    company,
    userId: "user-1",
    report,
    now: new Date("2026-12-20T18:00:05.000Z"),
    telegram: async () => ({ delivered: true, messageId: 4242 }),
  });
  assert(result.sent, `the report did not send: ${result.reason}`);
  assertEquals(rows.company_reports.length, 1);
  const row = rows.company_reports[0];
  assertEquals(row.telegram_delivered, true);
  assertEquals(row.telegram_reason, null);
  assertEquals(row.telegram_message_id, 4242);
});

Deno.test("a report that never reached Telegram records no id, and says why", async () => {
  const { client, rows } = fakeClient();
  await sendCompanyReport(client, {
    company,
    userId: "user-1",
    report,
    now: new Date("2026-12-20T18:00:05.000Z"),
    telegram: async () => ({ delivered: false, reason: "not_linked" }),
  });
  const row = rows.company_reports[0];
  assertEquals(row.telegram_delivered, false);
  assertEquals(row.telegram_reason, "not_linked");
  assertEquals(row.telegram_message_id, null);
});

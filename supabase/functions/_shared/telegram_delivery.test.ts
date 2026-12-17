import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildTaskMessage, deliverTaskReport, type TelegramDeliveryClient } from "./telegram_delivery.ts";

const userId = "123e4567-e89b-42d3-a456-426614174000";

function fakeClient(tables: Record<string, unknown[]>): TelegramDeliveryClient {
  return {
    from(table: string) {
      return {
        select() {
          return {
            eq() {
              return {
                limit: () => Promise.resolve({ data: tables[table] ?? [] }),
              };
            },
          };
        },
      };
    },
  };
}

Deno.test("task message leads with the task name and keeps one message", () => {
  const message = buildTaskMessage("أسعار المنافسين", "غيّر سعرين");
  assertEquals(message, "مهمة: أسعار المنافسين\n\nغيّر سعرين");
  assertEquals(buildTaskMessage("  ", ""), "مهمة");
  assertEquals(buildTaskMessage("t", "x".repeat(9000)).length <= 4096, true);
});

Deno.test("a report goes to the linked chat and nowhere else", async () => {
  const sent: Array<Record<string, unknown>> = [];
  const result = await deliverTaskReport(
    {
      supabase: fakeClient({
        telegram_links: [{ telegram_user_id: 555 }],
        telegram_chats: [{ telegram_chat_id: 777 }],
      }),
      botToken: "token",
      apiBase: "https://api.telegram.test",
      fetchImpl: (url, init) => {
        sent.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
        return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
      },
    },
    { userId, taskTitle: "مهمة أسبوعية", text: "خلصت" },
  );
  assertEquals(result.delivered, true);
  assertEquals(sent.length, 1);
  assertEquals(sent[0].url, "https://api.telegram.test/bottoken/sendMessage");
  assertEquals((sent[0].body as Record<string, unknown>).chat_id, 777);
  assertEquals((sent[0].body as Record<string, unknown>).text, "مهمة: مهمة أسبوعية\n\nخلصت");
});

Deno.test("an unlinked account is reported as unlinked instead of failing the run", async () => {
  const result = await deliverTaskReport(
    { supabase: fakeClient({ telegram_links: [] }), botToken: "token", fetchImpl: () => Promise.reject(new Error("no")) },
    { userId, taskTitle: "t", text: "x" },
  );
  assertEquals(result, { delivered: false, reason: "not_linked" });
});

Deno.test("a missing bot token is a normal state, not an error", async () => {
  const result = await deliverTaskReport(
    { supabase: fakeClient({}), botToken: null, fetchImpl: () => Promise.reject(new Error("no")) },
    { userId, taskTitle: "t", text: "x" },
  );
  assertEquals(result, { delivered: false, reason: "not_configured" });
});

Deno.test("a rejected send is recorded, not thrown", async () => {
  const result = await deliverTaskReport(
    {
      supabase: fakeClient({
        telegram_links: [{ telegram_user_id: 555 }],
        telegram_chats: [{ telegram_chat_id: 777 }],
      }),
      botToken: "token",
      fetchImpl: () => Promise.resolve(new Response("blocked", { status: 403 })),
    },
    { userId, taskTitle: "t", text: "x" },
  );
  assertEquals(result, { delivered: false, reason: "rejected", detail: "telegram_403" });
});

// Added with the conversion on 17 Dec: the delivery fell through to the global fetch, so a caller that
// never said how to send still sent over the live network.
Deno.test("a delivery with no injected fetch refuses instead of reading the live network", async () => {
  let threw = false;
  try {
    await deliverTaskReport(
      { supabase: fakeClient({ telegram_links: [{ telegram_user_id: 555 }] }), botToken: "token", fetchImpl: undefined as never },
      { userId, taskTitle: "t", text: "x" },
    );
  } catch (error) {
    threw = true;
    assert(String(error).includes("needs an injected fetchImpl"), String(error));
  }
  assert(threw, "the delivery ran without a fetch instead of refusing");
});

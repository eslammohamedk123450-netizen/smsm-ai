import { assert, assertEquals } from "jsr:@std/assert";
import { buildThreadBlock, readRecentThreads, THREAD_MAX_CHARS } from "./thread_context.ts";

/** A client that answers the two reads the module makes, and records how it was asked. */
function threadClient(conversations: Record<string, unknown>[], messages: Record<string, unknown>[]) {
  const calls: string[] = [];
  const chainFor = (rows: Record<string, unknown>[]) => {
    const chain: any = {
      select: (columns: string) => { calls.push(`select:${columns}`); return chain; },
      eq: (column: string, value: unknown) => { calls.push(`eq:${column}=${String(value)}`); return chain; },
      in: (column: string, values: unknown[]) => { calls.push(`in:${column}=${values.length}`); return chain; },
      order: (column: string) => { calls.push(`order:${column}`); return chain; },
      limit: (value: number) => { calls.push(`limit:${value}`); return chain; },
      then: (resolve: (value: unknown) => void) => resolve({ data: rows, error: null }),
    };
    return chain;
  };
  const client = {
    from: (table: string) => {
      calls.push(`from:${table}`);
      return chainFor(table === "suly_conversations" ? conversations : messages);
    },
  };
  return { client, calls };
}

const CONVERSATIONS = [
  { id: "c-here", title: "المشروع", updated_at: "2026-12-17T09:00:00Z" },
  { id: "c-tg", title: "تليجرام", updated_at: "2026-12-17T08:00:00Z" },
  { id: "c-old", title: null, updated_at: "2026-12-16T20:00:00Z" },
];

const MESSAGES = [
  { conversation_id: "c-here", content: "فين وصلنا في المشروع؟", created_at: "2026-12-17T09:00:00Z", role: "user" },
  { conversation_id: "c-tg", content: "أنا ببدأ مشروع اسمه سايبرسيكورت وأول خطوة قايمة بالعملاء المحتملين", created_at: "2026-12-17T08:00:00Z", role: "user" },
  { conversation_id: "c-old", content: "عندي مشكلة في العربية والميكانيكي قال الطرمبة باظت", created_at: "2026-12-16T20:00:00Z", role: "user" },
];

Deno.test("the block carries the last thing he said in his other conversations, current one first", async () => {
  const { client, calls } = threadClient(CONVERSATIONS, MESSAGES);
  const rows = await readRecentThreads(client, { userId: "u1", conversationId: "c-here" });
  assertEquals(rows[0].conversationId, "c-here", "the current conversation is first");
  assertEquals(rows.map((row) => row.conversationId), ["c-here", "c-tg", "c-old"]);
  // Scoped by the account, and the conversation is never a filter: every conversation is read.
  assert(calls.includes("eq:user_id=u1"), calls.join(","));
  assert(calls.includes("in:conversation_id=3"), calls.join(","));
  const block = buildThreadBlock(rows, "c-here")!;
  assert(block.includes("سايبرسيكورت"), block);
  assert(block.includes("(المحادثة دي)"), block);
  assert(block.includes("[المواضيع]"), block);
});

Deno.test("one conversation is not a thread that moved", async () => {
  const { client } = threadClient([CONVERSATIONS[0]], MESSAGES.slice(0, 1));
  const rows = await readRecentThreads(client, { userId: "u1", conversationId: "c-here" });
  assertEquals(rows, []);
  assertEquals(buildThreadBlock(rows, "c-here"), null);
  assertEquals(buildThreadBlock([{ conversationId: "c-here", title: "x", lastMessage: "y" }], "c-here"), null);
});

Deno.test("a failed read is no block, never a claim", async () => {
  const failing = { from: () => ({ select: () => ({ eq: () => ({ order: () => ({ limit: () => Promise.resolve({ data: null, error: { message: "boom" } }) }) }) }) }) };
  assertEquals(await readRecentThreads(failing as never, { userId: "u1", conversationId: "c-here" }), []);
});

Deno.test("when it has to be cut, the oldest conversation goes, never the newest", () => {
  const rows = [
    { conversationId: "c-here", title: "الأحدث", lastMessage: "آخر حاجة قالها هنا" },
    { conversationId: "c-2", title: "تانية", lastMessage: "x".repeat(200) },
    { conversationId: "c-3", title: "تالتة", lastMessage: "y".repeat(200) },
    { conversationId: "c-4", title: "أقدم", lastMessage: "z".repeat(200) },
  ];
  const block = buildThreadBlock(rows, "c-here")!;
  assert(block.length <= THREAD_MAX_CHARS, String(block.length));
  assert(block.includes("آخر حاجة قالها هنا"), block);
  assertEquals(block.includes("z".repeat(50)), false, "the oldest is the one that goes");
});

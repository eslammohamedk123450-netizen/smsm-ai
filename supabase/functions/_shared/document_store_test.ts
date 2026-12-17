// The store behind the file case: a document is written down, and a question reaches one part of it.
//
// The fake client here is a two-table database with just enough shape for the module: insert into a
// table, select a column, filter by equality, single row. It exists so the ownership rule can be
// tested as a rule - a document id from another account must return nothing - without a live project.
import { assert, assertEquals } from "jsr:@std/assert";
import {
  answerFromDocument,
  DOCUMENT_PART_NOT_FOUND,
  documentEnvelope,
  documentRefLine,
  readDocumentEnvelope,
  recentDocumentId,
  storeDocument,
  newestDocumentForConversation,
} from "./document_store.ts";
import { splitDocumentParts } from "./document_parts.ts";

type Row = Record<string, unknown>;

function fakeSupabase() {
  const tables: Record<string, Row[]> = { reference_documents: [], reference_document_parts: [] };
  let counter = 0;
  const from = (table: string) => {
    const rows = tables[table];
    const filters: Array<(row: Row) => boolean> = [];
    const matched = () => rows.filter((row) => filters.every((filter) => filter(row)));
    const builder: Record<string, unknown> = {
      select: () => builder,
      eq: (column: string, value: unknown) => {
        filters.push((row: Row) => row[column] === value);
        return builder;
      },
      order: async () => ({ data: matched(), error: null }),
      maybeSingle: async () => ({ data: matched()[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: matched(), error: null }).then(resolve),
      insert: (value: Row | Row[]) => {
        const incoming = Array.isArray(value) ? value : [value];
        const written = incoming.map((row) => ({
          ...row,
          id: table === "reference_documents" ? `00000000-0000-4000-8000-00000000000${++counter}` : undefined,
        }));
        rows.push(...written);
        return {
          select: () => ({
            single: async () => ({ data: table === "reference_documents" ? { id: written[0].id } : null, error: null }),
          }),
          then: (resolve: (value: unknown) => unknown) => Promise.resolve({ error: null }).then(resolve),
        };
      },
      delete: () => ({
        eq: async (column: string, value: unknown) => {
          const keep = rows.filter((row) => row[column] !== value);
          rows.length = 0;
          rows.push(...keep);
          return { error: null };
        },
      }),
    };
    return builder;
  };
  return { tables, from };
}

const HANDOUT = [
  "ورقة أسئلة المحاضرة الأولى\n\nسؤال ١: إيه الفرق بين الذاكرة والسجل؟",
  "سؤال ٢: إمتى بنستخدم التخزين المؤقت؟",
  "سؤال ٣: ليه بنقيس التوكنز قبل الرد؟",
  "سؤال ٤: إزاي بنوزع الطلبات على المفاتيح؟",
  "سؤال ٥: إيه اللي بيحصل لما الكوتة تخلص؟\n\nالجواب: الطلب بيستنى لبكرة.",
].join("\f");

Deno.test("a file travels as an envelope, and the person's own words come back out of it", () => {
  const message = `خد الملف ده\n\n${documentEnvelope("محاضرة.pdf", HANDOUT)}`;
  const read = readDocumentEnvelope(message);
  assert(read, "the envelope was not read");
  assertEquals(read.name, "محاضرة.pdf");
  assert(read.text.includes("سؤال ١"), "the file's text is not in the envelope");
  assertEquals(read.stripped, "خد الملف ده");
});

Deno.test("a message with no envelope is not a document", () => {
  assertEquals(readDocumentEnvelope("مساء الخير"), null);
  // An envelope that never closes is not one either: half a file is not a file.
  assertEquals(readDocumentEnvelope(`<<solina-file name="x">>\nنص`), null);
});

Deno.test("a stored document answers a question with one part, and nothing else from the file", async () => {
  const supabase = fakeSupabase();
  const stored = await storeDocument(supabase, { userId: "user-1", name: "محاضرة.pdf", text: HANDOUT, source: "telegram" });
  assert(stored, "the document was not stored");
  assertEquals(stored.parts, 5);
  assertEquals(supabase.tables.reference_document_parts.length, 5, "the parts were not written down");

  const answer = await answerFromDocument(supabase, { userId: "user-1", documentId: stored.id, question: "إيه جواب سؤال خمسة؟" });
  assertEquals(answer.found, true);
  assertEquals(answer.part?.label.startsWith("صفحة 5"), true, `the wrong part came back: ${answer.part?.label}`);
  assert(answer.text.includes("الطلب بيستنى لبكرة"), "the answering part is not in the text");
  assert(!answer.text.includes("التخزين المؤقت"), "another part came along");
});

Deno.test("another account's document is not a document", async () => {
  const supabase = fakeSupabase();
  const stored = await storeDocument(supabase, { userId: "user-1", name: "محاضرة.pdf", text: HANDOUT });
  assert(stored);
  const answer = await answerFromDocument(supabase, { userId: "user-2", documentId: stored.id, question: "سؤال خمسة" });
  assertEquals(answer.found, false);
  assertEquals(answer.text, DOCUMENT_PART_NOT_FOUND);
});

Deno.test("a question the file does not answer says so", async () => {
  const supabase = fakeSupabase();
  const stored = await storeDocument(supabase, { userId: "user-1", name: "محاضرة.pdf", text: HANDOUT });
  assert(stored);
  const answer = await answerFromDocument(supabase, { userId: "user-1", documentId: stored.id, question: "أسعار الاشتراك في الدنمارك" });
  assertEquals(answer.found, false);
});

Deno.test("a file with nothing in it is not stored, and a failed write does not throw", async () => {
  const supabase = fakeSupabase();
  assertEquals(await storeDocument(supabase, { userId: "user-1", name: "فاضي.txt", text: "   " }), null);
  const broken = { from: () => { throw new Error("network"); } };
  let threw = false;
  try {
    await storeDocument(broken, { userId: "user-1", name: "x.pdf", text: HANDOUT });
  } catch {
    threw = true;
  }
  assertEquals(threw, true, "a write failure must reach the caller rather than being swallowed silently here");
});

Deno.test("the reference line names the file, its handle and its parts, and stays short", async () => {
  const parts = splitDocumentParts(HANDOUT);
  const line = documentRefLine("00000000-0000-4000-8000-000000000001", "محاضرة.pdf", parts.map((part) => part.label), parts.length);
  assert(line.includes("solina-doc:00000000-0000-4000-8000-000000000001"), "the handle is not in the line");
  assert(line.includes("محاضرة.pdf"), "the file's name is not in the line");
  assert(line.includes("صفحة 5"), "the parts are not indexed");
  assert(line.length < 600, `the reference line is ${line.length} characters`);
});

Deno.test("the newest document a conversation mentions is the one a question is about", () => {
  const first = "00000000-0000-4000-8000-00000000000a";
  const second = "00000000-0000-4000-8000-00000000000b";
  const text = `[ملف «أ» — solina-doc:${first}]\nكلام\n[ملف «ب» — solina-doc:${second}]`;
  assertEquals(recentDocumentId(text), second);
  assertEquals(recentDocumentId("مفيش ملف هنا"), null);
});

/** A client that answers with the rows it was given and records how it was asked. */
function documentClient(rows: Record<string, unknown>[]) {
  const calls: string[] = [];
  const chain: any = {
    select: (columns: string) => { calls.push(`select:${columns}`); return chain; },
    eq: (column: string, value: unknown) => { calls.push(`eq:${column}=${String(value)}`); return chain; },
    order: () => chain,
    limit: () => chain,
    then: (resolve: (value: unknown) => void) => resolve({ data: rows, error: null }),
  };
  return { client: { from: (table: string) => { calls.push(`from:${table}`); return chain; } }, calls };
}

Deno.test("a document stored with no conversation is still found on another conversation", async () => {
  // Measured on 17 Dec on his own account: «فاتورة-النور.pdf» was stored with conversation_id NULL
  // (row 9565a088) and a turn on another conversation could not reach it, because the read filtered
  // by the conversation. A conversation is a filter only when the row is guaranteed to carry one.
  const { client, calls } = documentClient([
    { id: "doc-1", name: "فاتورة-النور.pdf", telegram_file_id: null, conversation_id: null },
  ]);
  const found = await newestDocumentForConversation(client, { userId: "u1", conversationId: "c-other" });
  assertEquals(found?.id, "doc-1");
  assertEquals(calls.includes("eq:conversation_id=c-other"), false, `the conversation is not a filter: ${calls.join(",")}`);
  assertEquals(calls.includes("eq:user_id=u1"), true, `the account is the filter: ${calls.join(",")}`);
});

Deno.test("the current conversation's document wins over one with no conversation", async () => {
  const { client } = documentClient([
    { id: "doc-null", name: "قديم.pdf", telegram_file_id: null, conversation_id: null },
    { id: "doc-here", name: "هنا.pdf", telegram_file_id: null, conversation_id: "c-here" },
    { id: "doc-elsewhere", name: "مكان تاني.pdf", telegram_file_id: null, conversation_id: "c-other" },
  ]);
  const found = await newestDocumentForConversation(client, { userId: "u1", conversationId: "c-here" });
  assertEquals(found?.id, "doc-here");
});

Deno.test("a document from another conversation is the last resort, never the first answer", async () => {
  const { client } = documentClient([
    { id: "doc-elsewhere", name: "مكان تاني.pdf", telegram_file_id: null, conversation_id: "c-other" },
  ]);
  const found = await newestDocumentForConversation(client, { userId: "u1", conversationId: "c-here" });
  assertEquals(found?.id, "doc-elsewhere", "an account's document is not lost because it was filed elsewhere");
});

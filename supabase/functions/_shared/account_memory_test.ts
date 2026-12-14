// The one memory per account: what it keeps, what it drops, and the fact that a
// memory written on one surface is read on another.
//
// The fake below is the store's contract, not its implementation: one row per
// (user, key), dedupe by content, and a read that answers only for one account.
// The real store is migration 20261213020000_account_memory.sql.

import { assertEquals, assert } from "jsr:@std/assert@1";
import {
  buildAccountMemoryBlock,
  distillTurnMemory,
  memoryKeyFor,
  readAccountMemory,
  rememberAccountMemory,
  rememberTurn,
  surfaceFromRequest,
} from "./account_memory.ts";

type Row = {
  id: string;
  user_id: string;
  memory_key: string;
  content: string;
  kind: string;
  title: string | null;
  surface: string | null;
  source_ref: string | null;
  importance: number;
  created_at: string;
  updated_at: string;
  status: string;
};

function fakeStore() {
  const rows: Row[] = [];
  let next = 0;
  const supabase = {
    rpc(name: string, params: Record<string, unknown>) {
      if (name === "suly_memory_write") {
        const content = String(params.p_content ?? "").trim();
        const key = String(params.p_memory_key ?? content.toLowerCase());
        const existing = rows.find((row) =>
          row.user_id === params.p_user_id && row.memory_key === key
        );
        if (existing) {
          existing.content = content;
          existing.importance = Math.max(existing.importance, Number(params.p_importance ?? 3));
          existing.surface = (params.p_surface as string | null) ?? existing.surface;
          existing.updated_at = new Date(Date.now() + 1000 * ++next).toISOString();
          return Promise.resolve({ data: existing.id, error: null });
        }
        const row: Row = {
          id: `mem-${++next}`,
          user_id: String(params.p_user_id),
          memory_key: key,
          content,
          kind: String(params.p_kind ?? "note"),
          title: (params.p_title as string | null) ?? null,
          surface: (params.p_surface as string | null) ?? null,
          source_ref: (params.p_source_ref as string | null) ?? null,
          importance: Number(params.p_importance ?? 3),
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          status: "active",
        };
        rows.push(row);
        return Promise.resolve({ data: row.id, error: null });
      }
      if (name === "suly_account_memory_read") {
        const query = String(params.p_query ?? "").toLowerCase();
        const words = query.split(/\s+/).filter((word) => word.length >= 3);
        const mine = rows
          .filter((row) => row.user_id === params.p_user_id && row.status === "active")
          .map((row) => {
            const text = row.content.toLowerCase();
            const lexical = query.length >= 3 && text.includes(query)
              ? 2
              : (words.some((word) => text.includes(word)) ? 1 : 0);
            return { row, lexical };
          })
          .sort((a, b) =>
            b.lexical - a.lexical
            || b.row.importance - a.row.importance
            || b.row.updated_at.localeCompare(a.row.updated_at)
          )
          .slice(0, Number(params.p_limit ?? 12))
          .map(({ row }) => ({
            id: row.id,
            content: row.content,
            kind: row.kind,
            title: row.title,
            surface: row.surface,
            importance: row.importance,
            created_at: row.created_at,
            updated_at: row.updated_at,
          }));
        return Promise.resolve({ data: mine, error: null });
      }
      return Promise.resolve({ data: null, error: { message: `unexpected rpc ${name}` } });
    },
  };
  return { supabase, rows };
}

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

Deno.test("a fact said on telegram is read back from the site", async () => {
  const { supabase } = fakeStore();

  const written = await rememberTurn(supabase, {
        completed: true,
    userId: USER_A,
    request: "افتكر إن أمي بتحب الورد الأبيض",
    answer: "تمام، هفتكرها.",
    surface: "telegram",
  });
  assert(written, "the turn should have written a memory");

  // The site asks the same store, with a different surface and a different question.
  const fromSite = await readAccountMemory(supabase, USER_A, "هدية لأمي ورد", { limit: 12 });
  assertEquals(fromSite.length, 1);
  assertEquals(fromSite[0].kind, "fact");
  assertEquals(fromSite[0].surface, "telegram");
  assert(fromSite[0].content.includes("الورد الأبيض"));
});

Deno.test("a turn that did not complete writes no memory row", async () => {
  const { supabase, rows } = fakeStore();
  const written = await rememberTurn(supabase, {
    userId: USER_A,
    request: "ابحث في ريبو smsm-ai عن loop guard",
    answer: "",
    surface: "app",
    didWork: true,
    completed: false,
  });
  assertEquals(written, null);
  assertEquals(rows.length, 0, "an unfinished turn must leave the store untouched");
});

Deno.test("a request line needs an answer behind it", () => {
  // Work ran, nothing came back: there is no outcome to record, so there is no memory.
  assertEquals(
    distillTurnMemory({ request: "ابحث في ريبو smsm-ai عن loop guard", answer: "", didWork: true }),
    null,
  );
  const line = distillTurnMemory({ request: "ابحث في ريبو smsm-ai عن loop guard", answer: "لقيت تلات ملفات", didWork: true });
  assert(line, "a request with an answer is still remembered");
  assert(line!.content.startsWith("طلب منّي"));
});

Deno.test("saying the same thing twice is one memory", async () => {
  const { supabase, rows } = fakeStore();
  for (let i = 0; i < 3; i += 1) {
    await rememberTurn(supabase, {
        completed: true,
      userId: USER_A,
      request: "أنا ساكن في طنطا",
      surface: "app",
    });
  }
  assertEquals(rows.length, 1);
});

Deno.test("one account never reads another account's memory", async () => {
  const { supabase } = fakeStore();
  await rememberAccountMemory(supabase, { userId: USER_A, content: "بيشتغل في شركة سولي", kind: "fact" });
  const other = await readAccountMemory(supabase, USER_B, "شركة سولي", { limit: 12 });
  assertEquals(other.length, 0);
  const own = await readAccountMemory(supabase, USER_A, "شركة سولي", { limit: 12 });
  assertEquals(own.length, 1);
});

Deno.test("small talk is not a memory, a fact is", () => {
  assertEquals(distillTurnMemory({ request: "مساء الخير", answer: "مساء النور" }), null);
  assertEquals(distillTurnMemory({ request: "عامل ايه", answer: "تمام" }), null);
  assertEquals(distillTurnMemory({ request: "شكرا", answer: "العفو" }), null);

  const fact = distillTurnMemory({ request: "أنا بدرس هندسة في طنطا", answer: "جامعة حلوة" });
  assert(fact);
  assertEquals(fact!.kind, "fact");
  assertEquals(fact!.importance, 4);

  const preference = distillTurnMemory({ request: "بحب القهوة السادة ومش بحب السكر", answer: "تمام" });
  assert(preference);
  assertEquals(preference!.kind, "preference");
});

Deno.test("an explicit remember request keeps the words, not the command", () => {
  const kept = distillTurnMemory({
    request: "افتكر إن موعد تسليم المشروع يوم 20 يناير",
    answer: "هفتكر",
  });
  assert(kept);
  assertEquals(kept!.kind, "fact");
  assertEquals(kept!.importance, 5);
  assertEquals(kept!.content, "موعد تسليم المشروع يوم 20 يناير");
});

Deno.test("a question is not turned into a fact about the person", () => {
  const asked = distillTurnMemory({ request: "أنا عايز إيه من الشهر ده؟", answer: "..." });
  assertEquals(asked, null);
});

Deno.test("a turn that did work leaves one task line", () => {
  const task = distillTurnMemory({
    request: "اعمل لي ملف فيه ملخص الاجتماع",
    answer: "تم، الملف جاهز",
    didWork: true,
  });
  assert(task);
  assertEquals(task!.kind, "task");
  assertEquals(task!.importance, 3);
  assertEquals(task!.content, "طلب منّي: اعمل لي ملف فيه ملخص الاجتماع");
});

Deno.test("a pasted credential is never remembered", () => {
  assertEquals(
    distillTurnMemory({ request: "خلي بالك الـ api_key = sk-abcdefghijklmnopqrstuvwxyz", answer: "..." }),
    null,
  );
  const saved = rememberAccountMemory({
    rpc: () => Promise.resolve({ data: "x", error: null }),
  } as any, { userId: USER_A, content: "password: hunter2hunter2", kind: "note" });
  return saved.then((id) => assertEquals(id, null));
});

Deno.test("the prompt block carries the memories and their kind", () => {
  const block = buildAccountMemoryBlock([
    {
      id: "1",
      content: "أمي بتحب الورد الأبيض",
      kind: "fact",
      title: null,
      surface: "telegram",
      importance: 5,
      created_at: null,
      updated_at: null,
    },
  ], "site");
  assert(block);
  assert(block!.includes("أمي بتحب الورد الأبيض"));
  assert(block!.includes("[حقيقة]"));
  assert(block!.includes("site"));
  assertEquals(buildAccountMemoryBlock([]), null);
});

Deno.test("the surface comes from the request header and defaults to the app", () => {
  const telegram = new Request("https://example.test", { headers: { "x-solina-surface": "telegram" } });
  assertEquals(surfaceFromRequest(telegram), "telegram");
  const plain = new Request("https://example.test");
  assertEquals(surfaceFromRequest(plain), "app");
  const junk = new Request("https://example.test", { headers: { "x-solina-surface": "'; drop table" } });
  assertEquals(surfaceFromRequest(junk), "app");
});

Deno.test("caller-supplied keys are namespaced and stable", () => {
  assertEquals(memoryKeyFor("site", "نفس الكلام"), memoryKeyFor("site", "  نفس   الكلام "));
  assert(memoryKeyFor("site", "x").startsWith("site-"));
  assert(memoryKeyFor("tool", "x") !== memoryKeyFor("site", "x"));
});

Deno.test("a fact about the person and a task line land in different scopes", async () => {
  const store = fakeStore();
  const scopes: string[] = [];
  const spy = {
    rpc(name: string, params: Record<string, unknown>) {
      if (name === "suly_memory_write") scopes.push(String(params.p_scope ?? ""));
      return store.supabase.rpc(name, params);
    },
  };
  await rememberTurn(spy as any, { userId: "u1", request: "أنا ساكن في طنطا", surface: "telegram", completed: true });
  await rememberTurn(spy as any, {
    userId: "u1",
    request: "ظبط لي ملف الأسعار",
    answer: "ظبطته وحفظته",
    surface: "telegram",
    didWork: true,
    completed: true,
  });
  assertEquals(scopes[0], "person");
  assertEquals(scopes[1], "conversation");
});

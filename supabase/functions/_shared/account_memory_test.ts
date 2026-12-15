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
  instructsHer,
  restatesTheTurn,
  memoryKeyFor,
  readAccountMemory,
  rememberAccountMemory,
  rememberSavedNote,
  SAVED_NOTE_SOURCE,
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
    // Every write names its turn, so the store answers the one question the writer asks first: is
    // this conversation a test's? These rows all come from his own thread.
    from(table: string) {
      return {
        select: () => ({
          eq: (_column: string, id: string) => ({
            limit: () => Promise.resolve({
              data: table === "suly_conversations" && id === CONV
                ? [{ id: CONV, title: "تليجرام · طزززززز فيكي", is_test: false }]
                : [],
              error: null,
            }),
          }),
        }),
      };
    },
  };
  return { supabase, rows };
}

const USER_A = "11111111-1111-4111-8111-111111111111";
/** Every write now has to name the turn it came from; this is his own thread. */
const CONV = "262836d7-ab0c-4da9-9a33-76b5ae23316e";
const USER_B = "22222222-2222-4222-8222-222222222222";

Deno.test("a fact said on telegram is read back from the site", async () => {
  const { supabase } = fakeStore();

  const written = await rememberTurn(supabase, {
        completed: true,
    userId: USER_A,
    request: "افتكر إن أمي بتحب الورد الأبيض",
    answer: "تمام، هفتكرها.",
    surface: "telegram",
    conversationId: CONV,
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

Deno.test("a request that only restates a command is not a memory", () => {
  // On 15 Dec his ten rows read «طلب منّي: <his message>»: a transcript of what he asked for, not a
  // fact about him. The thread already carries the request; a memory that is a log teaches her that
  // he is a list of tasks, which is worse than an empty memory.
  assertEquals(
    distillTurnMemory({ request: "ابحث في ريبو smsm-ai عن loop guard", answer: "لقيت تلات ملفات", didWork: true }),
    null,
  );
  assertEquals(
    distillTurnMemory({ request: "اعمل لي ملف فيه ملخص الاجتماع", answer: "تم، الملف جاهز", didWork: true }),
    null,
  );
});

Deno.test("saying the same thing twice is one memory", async () => {
  const { supabase, rows } = fakeStore();
  for (let i = 0; i < 3; i += 1) {
    await rememberTurn(supabase, {
        completed: true,
      userId: USER_A,
      request: "أنا ساكن في طنطا",
      surface: "app",
      conversationId: CONV,
    });
  }
  assertEquals(rows.length, 1);
});

Deno.test("one account never reads another account's memory", async () => {
  const { supabase } = fakeStore();
  await rememberAccountMemory(supabase, {
    userId: USER_A,
    content: "بيشتغل في شركة سولي",
    kind: "fact",
    // A row has to name the turn it came from; this test is about whose memory it lands in.
    sourceRef: "262836d7-ab0c-4da9-9a33-76b5ae23316e",
  });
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

Deno.test("what he did to her is an event, not a fact about who he is", () => {
  // The row this comes from, verbatim: it was stored as a fact about him, importance 4, and the
  // block handed it back to him the next day as something she knew. It is a message about an action
  // with an instruction inside it, and a fact has to describe a standing attribute.
  assertEquals(
    distillTurnMemory({ request: "انا حدتلك صلاحيه مستودع اسمه سولي بلس شوفي كده", answer: "تمام" }),
    null,
  );
  // A past action toward her, with no attribute in it.
  assertEquals(distillTurnMemory({ request: "بعتلك الملف على الواتساب", answer: "وصل" }), null);
  // An instruction in the middle of a sentence, where IMPERATIVE_OPENING cannot see it.
  assertEquals(distillTurnMemory({ request: "شوفي كده المشروع", answer: "..." }), null);

  // A question about her memory is a question, not a fact about him. «فاكره اسمي» was stored as a
  // person fact at 17:14 on 15 Dec, by the writer before this guard, and it loaded into the block.
  assertEquals(distillTurnMemory({ request: "فاكره اسمي", answer: "..." }), null);
  assertEquals(distillTurnMemory({ request: "فاكره اسمي؟", answer: "..." }), null);
  assertEquals(distillTurnMemory({ request: "أنا فاكره إني قلتلك", answer: "..." }), null);

  // And the standing attributes still land, including one that mentions telling her before.
  const lives = distillTurnMemory({ request: "أنا ساكن في طنطا", answer: "..." });
  assert(lives);
  assertEquals(lives!.kind, "fact");
  const told = distillTurnMemory({ request: "قولتلك إني بحب القهوة السادة", answer: "..." });
  assert(told, "a preference survives the word that reports telling her");
  assertEquals(told!.kind, "preference");
});

Deno.test("a question is not turned into a fact about the person", () => {
  const asked = distillTurnMemory({ request: "أنا عايز إيه من الشهر ده؟", answer: "..." });
  assertEquals(asked, null);
});

Deno.test("a message that carries a request and a fact keeps the fact", () => {
  // The request in front of the fact is no reason to forget the fact: this is the shape most of his
  // real messages have, a thing he wants and a thing about himself in the same sentence.
  const fact = distillTurnMemory({
    request: "اعملي موقع للشركة، أنا بشتغل في شركة سولي",
    answer: "تمام، هبدأ",
    didWork: true,
  });
  assert(fact, "the clause after the comma is a fact about him");
  assertEquals(fact!.kind, "fact");
  assertEquals(fact!.content, "أنا بشتغل في شركة سولي");
});

Deno.test("a pasted credential is never remembered", () => {
  assertEquals(
    distillTurnMemory({ request: "خلي بالك الـ api_key = sk-abcdefghijklmnopqrstuvwxyz", answer: "..." }),
    null,
  );
  const saved = rememberAccountMemory({
    rpc: () => Promise.resolve({ data: "x", error: null }),
  } as any, {
    userId: USER_A,
    content: "password: hunter2hunter2",
    kind: "note",
    // Named so the refusal is about the credential and not about a missing source.
    sourceRef: "262836d7-ab0c-4da9-9a33-76b5ae23316e",
  });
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

Deno.test("a fact lands as a person row, and a request alone lands as nothing", async () => {
  const store = fakeStore();
  const scopes: string[] = [];
  const spy = {
    rpc(name: string, params: Record<string, unknown>) {
      if (name === "suly_memory_write") scopes.push(String(params.p_scope ?? ""));
      return store.supabase.rpc(name, params);
    },
    from: (table: string) => (store.supabase as any).from(table),
  };
  await rememberTurn(spy as any, {
    userId: "u1",
    request: "أنا ساكن في طنطا",
    surface: "telegram",
    conversationId: CONV,
    completed: true,
  });
  await rememberTurn(spy as any, {
    userId: "u1",
    request: "ظبط لي ملف الأسعار",
    answer: "ظبطته وحفظته",
    surface: "telegram",
    conversationId: CONV,
    didWork: true,
    completed: true,
  });
  assertEquals(scopes[0], "person");
  assertEquals(scopes.length, 1, "a request with an answer is a log line, not a memory row");
});

/** A store that can also answer the one question the writer now asks: is this conversation a test's? */
function fakeProvenance(conversation: Record<string, unknown> | null, fail = false) {
  const written: Record<string, unknown>[] = [];
  const supabase = {
    rpc(name: string, params: Record<string, unknown>) {
      if (name === "suly_memory_write") written.push(params);
      return Promise.resolve({ data: `mem-${written.length}`, error: null });
    },
    from(table: string) {
      return {
        select: () => ({
          eq: (_column: string, id: string) => ({
            limit: () => Promise.resolve(
              fail
                ? { data: null, error: { message: "boom" } }
                : {
                  data: table === "suly_conversations" && conversation && String(conversation.id) === id
                    ? [conversation]
                    : [],
                  error: null,
                },
            ),
          }),
        }),
      };
    },
  };
  return { supabase, written };
}

const REAL_CONVERSATION = "262836d7-ab0c-4da9-9a33-76b5ae23316e";

Deno.test("a turn that ran in a test conversation writes no memory", async () => {
  const { supabase, written } = fakeProvenance({
    id: REAL_CONVERSATION,
    title: "sentence-run-4",
    is_test: true,
  });
  const result = await rememberTurn(supabase as any, {
    completed: true,
    userId: USER_A,
    request: "افتكر إنّي بحب القهوة السادة الصبح، ومبحبش السكر خالص",
    answer: "تمام، هفتكرها.",
    surface: "app",
    conversationId: REAL_CONVERSATION,
  });
  assertEquals(result, null);
  assertEquals(written.length, 0, "nothing a probe typed becomes a fact about him");
});

Deno.test("a turn that ran in a harness conversation writes no memory", async () => {
  const { supabase, written } = fakeProvenance({
    id: REAL_CONVERSATION,
    title: "harness-check",
    is_test: false,
  });
  const result = await rememberTurn(supabase as any, {
    completed: true,
    userId: USER_A,
    request: "أنا ساكن في طنطا",
    answer: "تمام.",
    surface: "app",
    conversationId: REAL_CONVERSATION,
  });
  assertEquals(result, null);
  assertEquals(written.length, 0);
});

Deno.test("a turn in his own conversation is still remembered", async () => {
  const { supabase, written } = fakeProvenance({
    id: REAL_CONVERSATION,
    title: "تليجرام · طزززززز فيكي",
    is_test: false,
  });
  const result = await rememberTurn(supabase as any, {
    completed: true,
    userId: USER_A,
    request: "أنا ساكن في طنطا",
    answer: "تمام.",
    surface: "telegram",
    conversationId: REAL_CONVERSATION,
  });
  assert(result, "his own turn still writes");
  assertEquals(written.length, 1);
  assertEquals(written[0].p_source_ref, REAL_CONVERSATION);
});

Deno.test("a write whose source cannot be checked is refused", async () => {
  const { supabase, written } = fakeProvenance(null, true);
  const result = await rememberTurn(supabase as any, {
    completed: true,
    userId: USER_A,
    request: "أنا ساكن في طنطا",
    answer: "تمام.",
    surface: "app",
    conversationId: REAL_CONVERSATION,
  });
  assertEquals(result, null);
  assertEquals(written.length, 0, "an unverified claim about him is not written");
});

Deno.test("a question and a command are not facts about him", () => {
  // The three rows written on 15 Dec: two of them were a probe asking her something and telling her
  // to do something, and both were stored as things he is.
  assertEquals(distillTurnMemory({ request: "إيه الخدمات اللي لسه محتاجة مفتاح", answer: "دي الخدمات" }), null);
  assertEquals(distillTurnMemory({ request: "شغلي الأغنية دي على سبوتيفاي", answer: "شغلتها" }), null);
  assertEquals(distillTurnMemory({ request: "فين أقرب صيدلية", answer: "قريبة منك" }), null);
  assertEquals(distillTurnMemory({ request: "افتح لي خزنة الأسرار", answer: "فتحتها" }), null);
  // A statement about himself is still a fact, including the one word that looks like both.
  const fact = distillTurnMemory({ request: "شغلي في الشركة تعبني الأسبوع ده", answer: "تمام." });
  assert(fact, "«شغلي في» is his work, not a command to play something");
  assertEquals(fact!.kind, "fact");
  const real = distillTurnMemory({ request: "أنا ساكن في طنطا", answer: "تمام." });
  assert(real);
});

Deno.test("a turn with no conversation to name writes nothing", async () => {
  const { supabase, written } = fakeProvenance(null, false);
  const result = await rememberTurn(supabase as any, {
    completed: true,
    userId: USER_A,
    request: "أنا ساكن في طنطا",
    answer: "تمام.",
    surface: "app",
  });
  assertEquals(result, null);
  assertEquals(written.length, 0, "a row nobody can trace is a row nobody can check");
});

Deno.test("the public writer cannot be talked past the source rule", async () => {
  const { supabase, written } = fakeProvenance(null, false);
  // A caller that invents the private option gets nothing: the only door that skips the rule is
  // rememberSavedNote, and it is a different function, not a flag.
  const result = await rememberAccountMemory(supabase as any, {
    userId: USER_A,
    content: "بيحب القهوة الصبح من غير سكر",
    kind: "fact",
    savedOnPurpose: true,
  } as any);
  assertEquals(result, null);
  assertEquals(written.length, 0);
});

Deno.test("a note he asked the agent to keep is written with no turn behind it", async () => {
  const { supabase, written } = fakeProvenance(null, false);
  const result = await rememberSavedNote(supabase as any, {
    userId: USER_A,
    content: "بيحب القهوة الصبح من غير سكر",
    kind: "note",
    surface: "worker",
  });
  assert(result, "the save-note door still works");
  assertEquals(written.length, 1);
  assertEquals(written[0].p_source_ref, SAVED_NOTE_SOURCE, "the note names its own door");
});

// --- One fact is one row ----------------------------------------------------------------------
//
// The store keyed a memory by a hash of its exact text, so «بحب القهوة السادة» and «أنا بحب القهوة
// السادة» were two rows that both looked true. These three are the behaviour, through the write path:
// reverting the key line in writeMemory makes the first and second red and leaves the third green,
// which is the pair of reds the rule needs.

Deno.test("two phrasings of one fact are one row, and the newer sentence wins", async () => {
  const { supabase, rows } = fakeStore();
  for (const request of ["بحب القهوة السادة", "أنا بحب القهوة السادة"]) {
    await rememberTurn(supabase, {
      userId: USER_A,
      request,
      surface: "telegram",
      conversationId: CONV,
      completed: true,
    });
  }
  assertEquals(rows.length, 1, "the same fact in two phrasings became two rows");
  assertEquals(rows[0].content, "أنا بحب القهوة السادة", "the older phrasing won");
});

Deno.test("a negation over the same words corrects the row instead of adding one", async () => {
  const { supabase, rows } = fakeStore();
  for (const request of ["بحب القهوة السادة", "مش بحب القهوة السادة"]) {
    await rememberTurn(supabase, {
      userId: USER_A,
      request,
      surface: "telegram",
      conversationId: CONV,
      completed: true,
    });
  }
  assertEquals(rows.length, 1, "a correction became a second fact");
  assertEquals(rows[0].content, "مش بحب القهوة السادة");
});

Deno.test("a negation over different words is a separate fact", async () => {
  const { supabase, rows } = fakeStore();
  for (const request of ["بحب القهوة السادة", "مش بحب القهوة باللبن"]) {
    await rememberTurn(supabase, {
      userId: USER_A,
      request,
      surface: "telegram",
      conversationId: CONV,
      completed: true,
    });
  }
  assertEquals(rows.length, 2, "two different preferences were merged into one");
});

Deno.test("a question about him is not a fact about him, on the rule-based writer too", () => {
  // His own account, 15 Dec 18:10: these two were stored as facts and would have been the first
  // thing she said when he asked what she remembered. The direct path's judgement was guarded
  // first and the same words came straight back through this writer on the router path.
  assertEquals(distillTurnMemory({ request: "أنا ساكن فين", answer: "إنت ساكن في طنطا" }), null);
  assertEquals(distillTurnMemory({ request: "بقول أنا ساكن فين", answer: "إنت ساكن في طنطا" }), null);
  // The door that should stay open: a statement still writes a fact.
  const kept = distillTurnMemory({ request: "أنا ساكن في طنطا", answer: "تمام" });
  assert(kept, "a statement about him must still be kept");
  assert(kept.content.includes("طنطا"), kept.content);
});

Deno.test("the memory block forbids opening a reply with a fact from it", () => {
  // A block of facts about a person, with no line saying when they may be said, is a block a model
  // warms up with: «طنطا منورة بيك يا اسلام» answered «خلصي الكتاب ده» on 15 Dec at 20:31.
  const block = buildAccountMemoryBlock([
    { kind: "fact", content: "ساكن في طنطا", importance: 4, title: null },
  ] as never);
  assert((block ?? "").includes("وما تفتحيش رد بحقيقة من هنا"), "the block does not forbid opening with a fact");
});

Deno.test("our voice marker never reaches a memory row", () => {
  const marked = "[رسالة صوتية من صاحب الحساب، مفرّغة إلى نص] انا ساكن في طنطة وبشتغل مهندس";
  const distilled = distillTurnMemory({ request: marked, answer: "تمام", spoken: true });
  assert(distilled, "what he said is still worth keeping");
  assert(!distilled.content.includes("رسالة صوتية"), distilled.content);
  assert(distilled.content.includes("طنطة"), distilled.content);
});

Deno.test("an instruction to her is not a fact about him", () => {
  // His account, 13 Dec, caught by hand on 15 Dec: «انا حدتلك صلاحيه مستودع اسمه سولي بلس شوفي كده»
  // was stored as a fact about him, and she would have read it back as one.
  const told = "انا حدتلك صلاحيه مستودع اسمه سولي بلس شوفي كده";
  assert(instructsHer(told), "a message that tells her to look is an instruction");
  assertEquals(distillTurnMemory({ request: told, answer: "تمام" }), null);
  assertEquals(restatesTheTurn(told, told), true);
  // And the door that stays open: a statement about him still writes a fact.
  assert(distillTurnMemory({ request: "أنا ساكن في طنطا", answer: "تمام" }));
});

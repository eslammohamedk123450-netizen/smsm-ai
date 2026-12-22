// The five scopes: what each turn carries, what it must never carry, and the rule
// that keeps a fixed break from being fixed twice.
//
// The fake below is the store's contract as `suly_memory_context` returns it, not its
// implementation: one jsonb object with the five slices. The real store is migration
// 20261213220000_memory_scopes.sql.

import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import {
  buildMemoryBlock,
  companyIntent,
  EMPTY_MEMORY_CONTEXT,
  identityIntent,
  type MemoryContext,
  personalMemoryAnswers,
  readMemoryContext,
  recordWorkFix,
  MEMORY_UNAVAILABLE_LINE,
  memoryNoteLines,
  namedHits,
  relevance,
  setWorkState,
  workFixFromCommit,
  workIntent,
  NOTHING_RECORDED_BLOCK,
} from "./memory_scopes.ts";

function context(overrides: Partial<MemoryContext> = {}): MemoryContext {
  return {
    ...EMPTY_MEMORY_CONTEXT,
    self: [
      { aspect: "name", statement: "اسمك سولينا، وبتتكلمي مصري." },
      { aspect: "boundary", statement: "متعرفيش نفسك كبوت شركة." },
    ],
    person: [
      {
        id: "p1",
        content: "أنا ساكن في طنطا",
        kind: "fact",
        title: null,
        surface: "telegram",
        importance: 4,
        updated_at: "2026-12-12T00:00:00Z",
      },
      {
        id: "p2",
        content: "بحب القهوة السادة",
        kind: "preference",
        title: null,
        surface: "app",
        importance: 4,
        updated_at: "2026-12-11T00:00:00Z",
      },
    ],
    conversation: [
      {
        id: "c1",
        content: "طلب منّي: ظبط لي صفحة الأسعار",
        kind: "task",
        title: "صفحة الأسعار",
        surface: "telegram",
        importance: 3,
        updated_at: "2026-12-13T10:00:00Z",
      },
    ],
    work: {
      state: [{
        area: "telegram",
        current_state: "الرسائل الصوتية داخلة وخارجة",
        open_items: ["فجوة 2.79 ثانية قبل الراوتر"],
        updated_at: "2026-12-13T18:00:00Z",
      }],
      entries: [
        {
          id: "w1",
          area: "telegram",
          title: "كود ربط الحساب مش بيتقري",
          symptom: "الكود بيترفض في البوت",
          cause: "حروف متشابهة في الكود",
          fix: "أبجدية ٣٠ رمز من غير الحروف المتشابهة",
          rule: "الكود قصير يتكتب من الموبايل",
          state: "fixed",
          commit_ref: "926118be",
          deploy_slug: "telegram-webhook",
          deploy_version: 47,
          hits: 2,
          last_seen_at: "2026-12-13T18:30:00Z",
        },
      ],
    },
    company: [{
      subject: "company",
      fact: "Suly Technologies اتأسست 2025",
      source: "suly.cloud",
      importance: 4,
    }],
    ...overrides,
  };
}

Deno.test("identity is not in the memory block, and what he said is", () => {
  // Measured on 15 Dec: the self section was 804 characters on every turn, and it held boundary
  // rules about her own identity - the same instructions the static prompt already carries - plus a
  // list of connected services the connection block already says. Identity belongs in the prompt.
  // What the block must still carry is the person's own words, which no other block has.
  const { block, included } = buildMemoryBlock(context(), {
    query: "مساء الخير",
    capabilities: ["GitHub"],
  });
  assert(block);
  assert(!block!.includes("[عن نفسها]"), "identity rules are back in the memory block");
  assert(!included.includes("self"), "the block reports a self section it does not have");
  assertStringIncludes(block!, "[الشخص]");
});

Deno.test("a company fact is never volunteered", () => {
  const greeting = buildMemoryBlock(context(), { query: "صباح الخير" });
  assertEquals(greeting.included.includes("company"), false);
  assert(!greeting.block!.includes("Suly Technologies"));
  assert(greeting.dropped.includes("company"));

  const asked = buildMemoryBlock(context(), { query: "إيه منتجات الشركة؟" });
  assert(asked.included.includes("company"));
  assertStringIncludes(asked.block!, "Suly Technologies");
});

Deno.test("where did we get to reads the work state, not the whole log", () => {
  const { block, included } = buildMemoryBlock(context(), {
    query: "فين وصلنا؟",
  });
  assert(included.includes("work"));
  assertStringIncludes(block!, "الرسائل الصوتية داخلة وخارجة");
  assertStringIncludes(block!, "فجوة 2.79 ثانية قبل الراوتر");
});

Deno.test("a break that came back says so out loud", () => {
  const { block } = buildMemoryBlock(context(), {
    query: "الكود مش بيتقري تاني",
  });
  assertStringIncludes(block!, "كود ربط الحساب مش بيتقري");
  assertStringIncludes(block!, "العلاج");
  assertStringIncludes(block!, "القاعدة");
  assertStringIncludes(block!, "حصل قبل كده");
});

Deno.test("an unrelated question carries no work entry", () => {
  const { block, dropped } = buildMemoryBlock(context(), {
    query: "اكتبي لي رسالة لصاحبي",
  });
  assert(dropped.includes("work"));
  assert(!block!.includes("كود ربط الحساب"));
});

Deno.test("asked whether you know me, she does not recite the record", () => {
  const { block } = buildMemoryBlock(context(), { query: "تعرفيني؟" });
  assertStringIncludes(block!, "متقرايش السجل");
  const personSection = block!.split("[الشخص]")[1]?.split("\n\n")[0] ?? "";
  const personLines = personSection.split("\n").filter((line) =>
    line.startsWith("- ")
  );
  assertEquals(personLines.length <= 2, true);
});

Deno.test("relevance prefers the whole question over a single word", () => {
  assertEquals(relevance("كود الربط", "كود الربط مش شغال"), 2);
  assertEquals(relevance("الربط", "كود الربط مش شغال"), 2);
  assertEquals(relevance("الكود الربط", "كود الربط مش شغال"), 1);
  assertEquals(relevance("قهوة", "كود الربط مش شغال"), 0);
});

Deno.test("intent words", () => {
  assert(workIntent("فين وصلنا في الشغل؟"));
  assert(workIntent("اللينك مش شغال"));
  assert(!workIntent("اكتبي قصيدة"));
  assert(companyIntent("مين مؤسس سولي؟"));
  assert(!companyIntent("ظبط لي الملف"));
  assert(identityIntent("فاكرني؟"));
  assert(!identityIntent("ظبط لي الملف"));
});

Deno.test("the block stays inside its budget", () => {
  const many = context({
    person: Array.from({ length: 12 }, (_, index) => ({
      id: `p${index}`,
      content: `حاجة قالها رقم ${index} وطولها مش قليل خالص عشان تاخد مساحة`,
      kind: "fact",
      title: null,
      surface: "app",
      importance: 5,
      updated_at: "2026-12-12T00:00:00Z",
    })),
  });
  const { block } = buildMemoryBlock(many, {
    query: "حاجة قالها",
    maxChars: 600,
  });
  assert(block!.length <= 600);
});

Deno.test("readMemoryContext maps the five slices and survives a missing one", async () => {
  const supabase = {
    rpc(name: string) {
      assertEquals(name, "suly_memory_context");
      return Promise.resolve({
        data: {
          person: [{
            id: "p1",
            content: "أنا ساكن في طنطا",
            kind: "fact",
            importance: 4,
          }],
          work: {
            state: [],
            entries: [{
              id: "w1",
              title: "حاجة اتكسرت",
              state: "fixed",
              hits: 3,
            }],
          },
          self: [{ aspect: "name", statement: "سولينا" }],
        },
        error: null,
      });
    },
  };
  const read = await readMemoryContext(supabase, "user-1", "فين وصلنا");
  assertEquals(read.person.length, 1);
  assertEquals(read.work.entries[0].hits, 3);
  assertEquals(read.company.length, 0);
  assertEquals(read.conversation.length, 0);
});

Deno.test("a store failure is an empty memory, never a thrown turn", async () => {
  const supabase = {
    rpc: () => Promise.resolve({ data: null, error: { message: "boom" } }),
  };
  const read = await readMemoryContext(supabase, "user-1", "أي حاجة");
  assertEquals(read.person.length, 0);
  assertEquals(read.self.length, 0);
  // And it says that it failed. The empty context used to be the whole answer, so a read that broke
  // and an account that had never been told anything were the same value - and the reply turned the
  // first into the second: «معنديش أي معلومة عن أختك» on a turn whose rows were in the table.
  assertEquals(read.readFailed, true);
});

Deno.test("recordWorkFix sends the row the store expects", async () => {
  let seen: Record<string, unknown> | null = null;
  const supabase = {
    rpc(name: string, params: Record<string, unknown>) {
      assertEquals(name, "suly_work_record");
      seen = params;
      return Promise.resolve({ data: "row-1", error: null });
    },
  };
  const id = await recordWorkFix(supabase, {
    title: "الكود مش بيتقري",
    area: "telegram",
    rule: "الكود قصير",
    commitRef: "926118be",
  });
  assertEquals(id, "row-1");
  assertEquals(seen!.p_rule, "الكود قصير");
  assertEquals(seen!.p_area, "telegram");
});

Deno.test("setWorkState reports whether the store took it", async () => {
  const ok = { rpc: () => Promise.resolve({ data: true, error: null }) };
  assertEquals(
    await setWorkState(ok, { area: "telegram", currentState: "شغال" }),
    true,
  );
  const bad = {
    rpc: () => Promise.resolve({ data: null, error: { message: "no" } }),
  };
  assertEquals(
    await setWorkState(bad, { area: "telegram", currentState: "شغال" }),
    false,
  );
});

Deno.test("a commit becomes a work row without anyone typing it again", () => {
  const row = workFixFromCommit(
    "fix(telegram): the code alphabet drops the look-alike letters\n\nA five-character code was refused because O and 0 were both in it.\n\nRule: الكود قصير يتكتب من الموبايل، ومن غير حروف تتلخبط",
    {
      commitRef: "926118be",
      deploySlug: "telegram-webhook",
      deployVersion: 47,
    },
  );
  assert(row);
  assertEquals(row!.area, "telegram");
  assertEquals(row!.title, "the code alphabet drops the look-alike letters");
  assertStringIncludes(row!.cause!, "O and 0");
  assertStringIncludes(row!.rule!, "الكود قصير");
  assertEquals(row!.deployVersion, 47);
  assertEquals(workFixFromCommit(""), null);
});

Deno.test("a personal fact answers before a search does", async () => {
  const seen: string[] = [];
  const supabase = {
    rpc(name: string, params: Record<string, unknown>) {
      seen.push(name);
      assertEquals(name, "suly_memory_person_match");
      return Promise.resolve({ data: params.p_query === "إيه أخبار مقابلة الشغل؟", error: null });
    },
  };
  assertEquals(await personalMemoryAnswers(supabase, "user-1", "إيه أخبار مقابلة الشغل؟"), true);
  assertEquals(await personalMemoryAnswers(supabase, "user-1", "إيه أخبار النهاردة في مصر؟"), false);
});

Deno.test("a failed memory check never fails the turn", async () => {
  const supabase = { rpc: () => Promise.resolve({ data: null, error: { message: "boom" } }) };
  assertEquals(await personalMemoryAnswers(supabase, "user-1", "أي حاجة"), false);
  assertEquals(await personalMemoryAnswers(supabase, "", "أي حاجة"), false);
});

/** A client that answers the provenance lookups the reader makes before the block is built. */
function fakeProvenanceStore(
  person: Record<string, unknown>[],
  memories: Record<string, unknown>[],
  conversations: Record<string, unknown>[],
  options: { fail?: boolean } = {},
) {
  return {
    rpc(name: string) {
      assertEquals(name, "suly_memory_context");
      return Promise.resolve({ data: { person, work: { state: [], entries: [] } }, error: null });
    },
    from(table: string) {
      return {
        select: () => ({
          in: (_column: string, ids: string[]) => Promise.resolve(
            options.fail
              ? { data: null, error: { message: "boom" } }
              : {
                data: (table === "agent_memories" ? memories : conversations)
                  .filter((row) => ids.includes(String(row.id))),
                error: null,
              },
          ),
        }),
      };
    },
  };
}

const TEST_CONVERSATION = "f8900538-047f-4ecb-9c63-503519f0079e";
const REAL_CONVERSATION = "262836d7-ab0c-4da9-9a33-76b5ae23316e";

Deno.test("a memory that came out of a test conversation never reaches the block", async () => {
  // 15 Dec: the coffee row came out of the harness conversation, and she said it back to him as his
  // own habit. The row is still there; what changes is that the reader stops trusting it.
  const supabase = fakeProvenanceStore(
    [
      { id: "m-coffee", content: "إنّي بحب القهوة السادة الصبح، ومبحبش السكر خالص", kind: "fact", importance: 5 },
      { id: "m-tanta", content: "أنا ساكن في طنطا", kind: "fact", importance: 4 },
    ],
    [
      { id: "m-coffee", source_ref: TEST_CONVERSATION, tags: null },
      { id: "m-tanta", source_ref: REAL_CONVERSATION, tags: null },
    ],
    [
      { id: TEST_CONVERSATION, title: "harness-check", is_test: true },
      { id: REAL_CONVERSATION, title: "تليجرام · طزززززز فيكي", is_test: false },
    ],
  );
  const read = await readMemoryContext(supabase as any, "user-1", "أنا بحب القهوة");
  assertEquals(read.person.map((memory) => memory.id), ["m-tanta"]);
});

Deno.test("a real conversation whose first message says harness still reaches the block", async () => {
  // The reviewer's measurement on 21 Dec: the writer stopped reading titles, and this lock still did,
  // so a memory was written and dropped on every read. Both locks read `is_test` and nothing else.
  const supabase = fakeProvenanceStore(
    [{ id: "m-harness", content: "بيشتغل على الharness الجديد بتاع الفريق", kind: "fact", importance: 4 }],
    [{ id: "m-harness", source_ref: REAL_CONVERSATION, tags: null }],
    [{ id: REAL_CONVERSATION, title: "إيه رأيك في الharness الجديد؟", is_test: false }],
  );
  const read = await readMemoryContext(supabase as any, "user-1", "الharness الجديد");
  assertEquals(read.person.map((memory) => memory.id), ["m-harness"]);
});

Deno.test("a row marked as a probe's never reaches the block either", async () => {
  // The three rows written on 15 Dec have no source at all, so the conversation check cannot see
  // them; the marker is what keeps them out.
  const supabase = fakeProvenanceStore(
    [{ id: "m-key", content: "عندي مفتاح أنثروبيك في الخزنة", kind: "fact", importance: 4 }],
    [{ id: "m-key", source_ref: null, tags: ["probe-source"] }],
    [],
  );
  const read = await readMemoryContext(supabase as any, "user-1", "الخزنة فيها إيه");
  assertEquals(read.person.length, 0);
});

Deno.test("a source that is a label, not a conversation, is kept and does not break the read", async () => {
  const supabase = fakeProvenanceStore(
    [{ id: "m-gift", content: "عايز فكرة هدية بسيطة لأمي", kind: "fact", importance: 4 }],
    [{ id: "m-gift", source_ref: "telegram 2026-12-11 16:01", tags: null }],
    [],
  );
  const read = await readMemoryContext(supabase as any, "user-1", "هدية لأمي");
  assertEquals(read.person.map((memory) => memory.id), ["m-gift"]);
});

Deno.test("a provenance lookup that fails keeps every row rather than emptying the memory", async () => {
  const supabase = fakeProvenanceStore(
    [{ id: "m-tanta", content: "أنا ساكن في طنطا", kind: "fact", importance: 4 }],
    [],
    [],
    { fail: true },
  );
  const read = await readMemoryContext(supabase as any, "user-1", "أنا ساكن فين");
  assertEquals(read.person.length, 1, "one broken lookup must not silence his memory");
});

Deno.test("a fail-open says so, with the number of rows it kept", async () => {
  // The filter must never vanish quietly: if the provenance lookup throws, the memory block still
  // loads, and the record says which event it was and how many rows went in unchecked.
  const supabase = fakeProvenanceStore(
    [
      { id: "m-tanta", content: "أنا ساكن في طنطا", kind: "fact", importance: 4 },
      { id: "m-coffee", content: "إنّي بحب القهوة السادة الصبح", kind: "fact", importance: 5 },
    ],
    [],
    [],
    { fail: true },
  );
  const lines: string[] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => lines.push(args.map(String).join(" "));
  try {
    const read = await readMemoryContext(supabase as any, "user-1", "أنا ساكن فين");
    assertEquals(read.person.length, 2);
  } finally {
    console.warn = original;
  }
  const event = lines.find((line) => line.includes("memory_provenance_unavailable"));
  assert(event, `the fail-open must be named in the record: ${JSON.stringify(lines)}`);
  assertStringIncludes(event!, '"kept":2');
});

// --- What a greeting carries, and what it must never turn into -------------------------------
//
// On 15 Dec the block for «هلا» was 493 characters: one stale sentence about a repo permission and
// three old task lines. The one thing he had told her about himself - «عايز فكرة هدية بسيطة لأمي مش
// غالية» - was stored at importance 3 and scored nothing against a greeting, so it was dropped
// before the block existed. A memory she can never say is worse than no memory.

const GIFT = {
  id: "gift",
  content: "عايز فكرة هدية بسيطة لأمي مش غالية",
  kind: "preference" as const,
  title: null,
  surface: "telegram",
  importance: 3,
  updated_at: "2026-12-11T00:00:00Z",
};

Deno.test("a greeting carries what the account knows about the person, and the block stays small", () => {
  const selection = buildMemoryBlock(
    context({ person: [GIFT], conversation: [] }),
    { query: "هلا", surface: "telegram" },
  );
  assertStringIncludes(selection.block ?? "", "فكرة هدية");
  assert(
    (selection.block ?? "").length < 1100,
    `the block for a greeting grew to ${(selection.block ?? "").length} characters`,
  );
});

Deno.test("a preference reaches the block without a word match, and never more than two of them", () => {
  const preferences = [1, 2, 3, 4].map((index) => ({
    ...GIFT,
    id: `pref${index}`,
    content: `تفضيل رقم ${index}`,
  }));
  const selection = buildMemoryBlock(
    context({ person: preferences, conversation: [] }),
    { query: "إيه اللي فاكره عني", surface: "telegram" },
  );
  const lines = (selection.block ?? "").split("\n").filter((line) =>
    line.startsWith("- ") && line.includes("تفضيل")
  );
  assertEquals(lines.length, 2, "a preference is carried, but two lines is the hard limit");
});

Deno.test("a work question carries the work section and does not become a person dump", () => {
  const selection = buildMemoryBlock(
    context({ person: [GIFT], conversation: [] }),
    { query: "فين وصلنا في الشغل", surface: "telegram" },
  );
  assertStringIncludes(selection.block ?? "", "[الشغل]");
  assertEquals((selection.block ?? "").includes("[الشخص]"), false);
  assertEquals(selection.included.includes("person"), false);
});

Deno.test("an account with no person rows gets no person section at all", () => {
  const selection = buildMemoryBlock(
    context({ person: [], conversation: [] }),
    { query: "هلا", surface: "telegram" },
  );
  assertEquals(selection.included.includes("person"), false);
  assertEquals((selection.block ?? "").includes("[الشخص]"), false);
});

Deno.test("a greeting carries two rows at most, however much the account holds", () => {
  const person = [1, 2, 3, 4, 5].map((index) => ({
    ...GIFT,
    id: `f${index}`,
    content: `حاجة رقم ${index}`,
    kind: "fact" as const,
    importance: 5,
  }));
  const selection = buildMemoryBlock(
    context({ person, conversation: [], company: [] }),
    { query: "صباح الخير", surface: "telegram" },
  );
  const lines = (selection.block ?? "").split("\n").filter((line) =>
    line.startsWith("- ")
  );
  // Two, not three: measured on 16 Dec, a greeting's block was 841 characters and most of it was rows
  // the message was not about. The cap came down with the retrieval deciding what fills it.
  assertEquals(lines.length, 2);
});

Deno.test("a question that names a person carries that person's rows, the city included", () => {
  // Measured on a fresh account on 15 Dec: the question rendered two lines, both the sister's name,
  // and «أخته منة تسكن في الإسكندرية» never reached her. She answered «مش موجود عندي هي ساكنة فين»
  // and she was right about what she had been given.
  const rows = [
    { id: "1", kind: "fact", title: null, content: "لديه أخت اسمها منة.", importance: 3, updated_at: "2026-12-15T19:09:15Z", feature: null, surface: "site" },
    { id: "2", kind: "preference", title: null, content: "أخته منة تحب المشمش.", importance: 3, updated_at: "2026-12-15T19:09:15Z", feature: null, surface: "site" },
    { id: "3", kind: "fact", title: null, content: "أخته منة تسكن في الإسكندرية.", importance: 3, updated_at: "2026-12-15T19:09:15Z", feature: null, surface: "site" },
    { id: "4", kind: "fact", title: null, content: "اسم أخته منة.", importance: 3, updated_at: "2026-12-15T19:11:01Z", feature: null, surface: "site" },
  ];
  const context = { person: rows, conversation: [], work: { state: [], entries: [] }, company: [], self: [] };
  const named = buildMemoryBlock(context as never, { query: "اسم أختي إيه وفين ساكنة؟", maxChars: 1800 } as never);
  const namedBlock = typeof named === "string" ? named : String((named as { block?: string }).block ?? "");
  assert(namedBlock.includes("تسكن في الإسكندرية"), namedBlock);

  // A question that names nobody carries two lines now, down from three.
  const plain = buildMemoryBlock(context as never, { query: "إزيك", maxChars: 1800 } as never);
  const plainBlock = typeof plain === "string" ? plain : String((plain as { block?: string }).block ?? "");
  assertEquals(plainBlock.split("\n").filter((line) => line.startsWith("- ")).length, 2);
});

Deno.test("every block carries the one rule that keeps her out of the store", () => {
  // The rule lived in the self slice, and the slice is dropped. Measured after that on 15 Dec: the
  // fact turn wrote one row and she said «أنا سجلت إن منة أختك ساكنة في إسكندرية وبتحب المشمش»,
  // false about two of the three. The persona is his text and carries no such rule, so it rides here.
  const context = {
    person: [{ id: "1", kind: "fact", title: null, content: "ساكن في طنطا.", importance: 4, updated_at: "2026-12-15T19:00:00Z", feature: null, surface: "site" }],
    conversation: [], work: { state: [], entries: [] }, company: [], self: [],
  };
  const out = buildMemoryBlock(context as never, { query: "أنا ساكن في طنطا", maxChars: 1800 } as never);
  const block = typeof out === "string" ? out : String((out as { block?: string }).block ?? "");
  assert(block.includes("متتكلميش عن التسجيل"), block);
  // A promise to remember is a claim about the store, said before the write is known to have landed.
  // Measured on 15 Dec: «أنا عندي أخت اسمها منة» got «تمام، هفتكر هنا إن أختك منة...». Same rule as
  // the denial line, not a second guard: she may not describe the store, whether she says it is full
  // or says she will fill it.
  // The wording that survived the merge is the fuller one on release/v1; the law is the same one,
  // and it names the same promise: «ومتوعديش بيه كمان».
  assert(block.includes("ومتوعديش بيه كمان"), block);
  assert(block.includes("هفتكر هنا"), block);
  // Two more claims about her own machinery, measured by the quality benchmark on 15 Dec:
  // T5 answered a price question with live numbers and no source, and T9 answered a news question with
  // «مش قادرة أقرأ الأخبار الحالية» on the same build where another turn read a live page. So the rule
  // names both cases: what she can do is not guessed, and a number that came from a tool carries the
  // link that tool returned.
  assert(block.includes("مش حاجة تخمّنيها"), block);
  assert(block.includes("الأداة فشلت"), block);
  // Measured on his own Telegram thread on 15 Dec: he attached a PDF twice, asked four times, and got
  // «هيجيلك في رسالة تانية» three times before any job existed to keep the promise. A promise about a
  // later delivery is the same defect as «هفتكر»: it is a claim about machinery, made before it ran.
  assert(block.includes("اللي فتحتيه يقدر يسلّمه فعلاً"), block);
  // And the reason the rule exists: a job row is not a format. Measured at 23:19, a PDF promised
  // with a queued row and no way to render one.
  assert(block.includes("غير لما الأداة تكون عملته"), block);
  assert(block.includes("متوعديش بملف أو PDF"), block);
});

Deno.test("an account with no rows is told it has nothing, instead of being left to guess", () => {
  // Measured on 16 Dec on a19ed83e-5655-4750-87a3-abae91e2fe56, a brand-new account with zero rows:
  // «ابعتلي ملف PDF فيه كل حاجة عرفها عني» came back with a nickname, a naming rule and a priority
  // that exist in no row of any account. The block was null, so the turn carried nothing that said
  // the account knows nothing, and a request to write the person down got an invented person.
  const empty = {
    person: [],
    conversation: [],
    work: { state: [], entries: [] },
    company: [],
    self: [],
  } as never;
  const result = buildMemoryBlock(empty, { query: "ابعتلي ملف PDF فيه كل حاجة عرفها عني", surface: "site", conversation: [] });
  assertEquals(result.block, NOTHING_RECORDED_BLOCK);
  assert(String(result.block).includes("مفيش أي حاجة مسجلة"), String(result.block));
  // It says what it does not know, and it names no fact about anybody.
  assert(!String(result.block).includes("يسكن"), String(result.block));
});

Deno.test("an account with rows keeps a null block when none of them belong in this turn", () => {
  // The other side: an account that has rows must not be told it knows nothing just because this
  // question did not select any of them.
  const context = {
    person: [{ id: "1", content: "يسكن في طنطا", kind: "fact", importance: 5, updated_at: "2026-12-16T00:00:00Z" }],
    conversation: [],
    work: { state: [], entries: [] },
    company: [],
    self: [],
  } as never;
  const result = buildMemoryBlock(context, { query: "", surface: "site", conversation: [], maxChars: 1 });
  assertEquals(result.block === NOTHING_RECORDED_BLOCK, false, String(result.block));
});

// The two ways a question about a person was lost, both measured on 22 Dec on real rows.
//
// First: the matcher compared the raw word, and Arabic in a chat carries its question mark inside the
// word. «مين منة؟» scored 0 against «عنده أخت اسمها منة», so every row was dropped and the block came
// out null. Second: a read that threw returned the empty context, which every caller reads as «he
// never told me that», so a turn whose rows were in the table answered «معنديش أي معلومة».
Deno.test("a name with its punctuation still matches, and the row survives the importance floor", () => {
  assertEquals(relevance("مين منة؟", "عنده أخت اسمها منة"), 1);
  assertEquals(relevance("فين منة؟", "عنده أخت اسمها منة"), 1);
  // The floor itself is unchanged: a row that shares nothing with the message is still dropped.
  assertEquals(relevance("الجو عامل إيه؟", "عنده أخت اسمها منة"), 0);
});

Deno.test("asking about the sister by name alone carries her rows into the block", () => {
  const rows = {
    ...EMPTY_MEMORY_CONTEXT,
    person: [
      {
        id: "f1",
        content: "عنده أخت اسمها منة",
        kind: "fact" as const,
        title: null,
        surface: "telegram",
        importance: 3,
        updated_at: "2026-12-22T02:05:57Z",
        feature: null,
      },
      {
        id: "f2",
        content: "أخته منة ساكنة في إسكندرية",
        kind: "fact" as const,
        title: null,
        surface: "telegram",
        importance: 1,
        updated_at: "2026-12-22T02:06:06Z",
        feature: null,
      },
    ],
  };
  const out = buildMemoryBlock(rows as never, {
    query: "مين منة؟",
    surface: "telegram",
    saveFailed: false,
    capabilities: [],
    conversation: [],
  } as never);
  assert(out.block !== null, "the block is null: the name matched nothing");
  assertStringIncludes(out.block!, "عنده أخت اسمها منة");
  assertStringIncludes(out.block!, "أخته منة ساكنة في إسكندرية");
});

Deno.test("a failed read is written into the prompt, and it is not the empty account's sentence", () => {
  const failed = { ...EMPTY_MEMORY_CONTEXT, readFailed: true };
  const out = buildMemoryBlock(failed as never, {
    query: "اسم أختي إيه وفين ساكنة؟",
    surface: "telegram",
    saveFailed: false,
    capabilities: [],
    conversation: [],
  } as never);
  assert(out.block !== null, "a failed read produced no block at all, which reads as an empty account");
  assertStringIncludes(out.block!, MEMORY_UNAVAILABLE_LINE);
  assert(out.block !== NOTHING_RECORDED_BLOCK, "a failed read says the same thing as an empty account");

  // The other half of the pair: an account with nothing stored keeps its own sentence.
  const empty = buildMemoryBlock(EMPTY_MEMORY_CONTEXT, {
    query: "اسم أختي إيه وفين ساكنة؟",
    surface: "telegram",
    saveFailed: false,
    capabilities: [],
    conversation: [],
  } as never);
  assertEquals(empty.block, NOTHING_RECORDED_BLOCK);
});

Deno.test("the planner's note carries the failure, so the step that decides never reads silence", () => {
  assertEquals(memoryNoteLines({ ...EMPTY_MEMORY_CONTEXT, readFailed: true }), [MEMORY_UNAVAILABLE_LINE]);
  assertEquals(memoryNoteLines(EMPTY_MEMORY_CONTEXT), []);
  const withRows = memoryNoteLines({
    ...EMPTY_MEMORY_CONTEXT,
    person: [{
      id: "f1",
      content: "عنده أخت اسمها منة",
      kind: "fact",
      title: null,
      surface: "telegram",
      importance: 3,
      updated_at: "2026-12-22T02:05:57Z",
      feature: null,
    }],
  } as never);
  assertEquals(withRows.length, 2);
  assertStringIncludes(withRows[1], "منة");
});

// The two halves of the name rule, each pinned where it actually decides something.
//
// `namedHits` is what tells the block a question names a person, and it went through `stemWords` -
// which strips the Arabic ending, so «منة» became «من», two letters, and was dropped as too short. A
// question naming her then matched nobody. The word is kept when the ending is the whole word.
Deno.test("a name whose ending is its last letter still counts as naming someone", () => {
  assertEquals(namedHits("مين منة؟", { content: "عنده أخت اسمها منة" }), 1);
  // And it is not a match for everything: a question about the weather names nobody.
  assertEquals(namedHits("الجو عامل إيه؟", { content: "عنده أخت اسمها منة" }), 0);
});

// The name rule lives in `personTurn`, not on the importance gate: a row with a name match makes
// `namesAPerson` true, which makes the turn a person turn, which skips the gate entirely. So the guard
// has to be a row that only a name can save - importance 1, and nothing the question shares as a
// substring («أختي» against «أخته» is a stem match, not a substring one).
Deno.test("a name is what saves a row that would otherwise fall under the importance floor", () => {
  const rows = {
    ...EMPTY_MEMORY_CONTEXT,
    person: [{
      id: "f1",
      content: "أخته منة ساكنة في إسكندرية",
      kind: "fact" as const,
      title: null,
      surface: "telegram",
      importance: 1,
      updated_at: "2026-12-22T02:06:06Z",
      feature: null,
    }],
  };
  // «أختي» shares no substring with «أخته», so the lexical score is 0; only the stem matches.
  const out = buildMemoryBlock(rows as never, {
    query: "أختي فين؟",
    surface: "telegram",
    saveFailed: false,
    capabilities: [],
    conversation: [],
  } as never);
  assert(out.block !== null, "the row was dropped: score 0 and importance 1 is under the floor");
  assertStringIncludes(out.block!, "إسكندرية");
});

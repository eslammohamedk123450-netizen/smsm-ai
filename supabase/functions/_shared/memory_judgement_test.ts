import { assertEquals, assert} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { extractTurnMemories, parseMemories, rememberWhatMatters } from "./memory_judgement.ts";
import type { JudgementFetch } from "./memory_judgement.ts";

// The two defects measured on a fresh account on 15 Dec: a question turn wrote «اسم أخته منة.» because
// her answer repeated the block she was handed, and one statement became three rows for one fact.

function store(calls: string[]) {
  return {
    rpc: (name: string, params: Record<string, unknown>) => {
      calls.push(`${name}:${String(params.p_content ?? "")}`);
      return Promise.resolve({ data: "row-1", error: null });
    },
  };
}

function judgement(
  memories: { content: string; kind?: string; importance?: number; about?: string; subject?: string; attribute?: string; span?: string; attribution?: string }[],
): typeof fetch {
  return (() =>
    Promise.resolve(
      new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ memories }) } }] }), { status: 200 }),
    )) as unknown as typeof fetch;
}

const BLOCK = "الحاجات اللي فاكراها عنه:\n- لديه أخت اسمها منة.\n- أخته منة تسكن في الإسكندرية.";

Deno.test("a memory that only repeats the block she was handed is not written again", async () => {
  const calls: string[] = [];
  await rememberWhatMatters(store(calls) as never, {
    userId: "u1",
    message: "اسم أختي إيه وفين ساكنة؟",
    answer: "اسم أختك منة، ومش موجود عندي هي ساكنة فين.",
    conversationId: "c1",
    surface: "site",
    model: "m",
    endpoint: "https://provider.example/v1/chat/completions",
    key: "k",
    // The row cites a span that is really in his question, so it is a real reading of his words: the
    // block check, not the span check, is what refuses it.
    fetchImpl: judgement([{
      content: "اسم أخته منة.",
      kind: "fact",
      importance: 3,
      about: "him",
      subject: "أخته",
      attribute: "الاسم",
      span: "اسم أختي", attribution: "اسم أختي",
    }]),
    knownText: BLOCK,
  });
  assertEquals(calls, [], "the block is not new information, so nothing is written");
});

Deno.test("a fact he stated that is not in the block is still written", async () => {
  const calls: string[] = [];
  await rememberWhatMatters(store(calls) as never, {
    userId: "u1",
    message: "أنا بشتغل دكتور أسنان في المنصورة",
    answer: "تمام يا دكتور.",
    conversationId: "c1",
    surface: "site",
    model: "m",
    endpoint: "https://provider.example/v1/chat/completions",
    key: "k",
    // A paraphrase is the point: «يعمل طبيب أسنان» shares no word with «بشتغل دكتور أسنان» except the
    // city, and the span it cites is his own words.
    fetchImpl: judgement([{
      content: "يعمل طبيب أسنان في المنصورة.",
      kind: "fact",
      importance: 4,
      about: "him",
      subject: "هو",
      attribute: "الشغل",
      span: "بشتغل دكتور أسنان في المنصورة", attribution: "بشتغل دكتور أسنان في المنصورة",
    }]),
    knownText: BLOCK,
  });
  // The store counts every call it gets, and the writer now reads the account before it writes (the
  // row has a key, so the read is the comparison). The write is the thing this test is about.
  assertEquals(calls.filter((call) => call.startsWith("suly_memory_write")).length, 1, `the new fact is written: ${JSON.stringify(calls)}`);
});

Deno.test("one fact split across two rows is written once", async () => {
  const calls: string[] = [];
  await rememberWhatMatters(store(calls) as never, {
    userId: "u1",
    message: "أنا بشتغل دكتور أسنان في المنصورة",
    answer: "تمام.",
    conversationId: "c1",
    surface: "site",
    model: "m",
    endpoint: "https://provider.example/v1/chat/completions",
    key: "k",
    fetchImpl: judgement([
      {
        content: "يعمل طبيب أسنان في المنصورة.",
        kind: "fact",
        importance: 4,
        about: "him",
        subject: "هو",
        attribute: "الشغل",
        span: "بشتغل دكتور أسنان في المنصورة", attribution: "بشتغل دكتور أسنان في المنصورة",
      },
      { content: "طبيب أسنان.", kind: "fact", importance: 3, about: "him", subject: "هو", attribute: "الشغل", span: "دكتور أسنان", attribution: "دكتور أسنان" },
    ]),
    knownText: null,
  });
  assertEquals(calls.filter((call) => call.startsWith("suly_memory_write")).length, 1, `the shorter row is the same row again: ${JSON.stringify(calls)}`);
});

Deno.test("the same subject and attribute is one row, whatever the value says", async () => {
  const keys: string[] = [];
  const capture = {
    rpc: (name: string, params: Record<string, unknown>) => {
      // The writer now reads the account's rows first, so only the writes carry a key.
      if (name === "suly_memory_write") keys.push(String(params.p_memory_key ?? ""));
      if (name === "suly_account_memory_read") return Promise.resolve({ data: [], error: null });
      return Promise.resolve({ data: "row-1", error: null });
    },
  };
  const city = (value: string): typeof fetch =>
    (() =>
      Promise.resolve(
        new Response(JSON.stringify({
          choices: [{
            message: {
              content: JSON.stringify({
                memories: [{
                  content: `أخته منة تسكن في ${value}.`,
                  kind: "fact",
                  importance: 3,
                  about: "him",
                  subject: "أخته منة",
                  attribute: "المدينة",
                  span: `ساكنة في ${value}`, attribution: `ساكنة في ${value}`,
                }],
              }),
            },
          }],
        }), { status: 200 }),
      )) as unknown as typeof fetch;

  for (const value of ["الإسكندرية", "القاهرة"]) {
    await rememberWhatMatters(capture as never, {
      userId: "u1",
      message: `أخته منة ساكنة في ${value}`,
      answer: "تمام.",
      conversationId: "c1",
      surface: "site",
      model: "m",
      endpoint: "https://provider.example/v1/chat/completions",
      key: "k",
      fetchImpl: city(value),
      knownText: null,
    });
  }
  assertEquals(keys.length, 2);
  assertEquals(keys[0], keys[1], "a corrected city is the same row, so the store updates it in place");
  assertEquals(keys[0].includes("الإسكندرية") || keys[0].includes("القاهرة"), false, "the value is not in the key");
});


Deno.test("a subject that is only a name still matches the row already stored", async () => {
  // Measured live on 15 Dec, site-chat v29: «أنا عندي أخت اسمها منة» wrote fact:name-أخته-منة, then
  // «عندي أخت اسمها منة برضه» wrote fact:family-منة beside it. The second turn's subject was the bare
  // name, stemming left nothing of it, and the check bailed out instead of comparing the content.
  const writes: string[] = [];
  let stored: string[] = [];
  const store = {
    rpc: (name: string, params: Record<string, unknown>) => {
      if (name === "suly_memory_write") {
        writes.push(String(params.p_memory_key ?? ""));
        stored = [...stored, String(params.p_content ?? "")];
        return Promise.resolve({ data: "row-1", error: null });
      }
      if (name === "suly_account_memory_read") {
        return Promise.resolve({ data: stored.map((content) => ({ content })), error: null });
      }
      return Promise.resolve({ data: null, error: null });
    },
  };
  const turns = [
    { content: "اسم أخته منة", subject: "أخته منة", attribute: "الاسم", span: "عندي أخت اسمها منة", attribution: "عندي أخت اسمها منة" },
    { content: "عنده أخت اسمها منة", subject: "منة", attribute: "العائلة", span: "أخت اسمها منة", attribution: "أخت اسمها منة" },
  ];
  for (const turn of turns) {
    await rememberWhatMatters(store as never, {
      userId: "u1",
      message: "أنا عندي أخت اسمها منة",
      answer: "تمام.",
      conversationId: "c1",
      surface: "site",
      model: "m",
      endpoint: "https://provider.example/v1/chat/completions",
      key: "k",
      fetchImpl: (() =>
        Promise.resolve(new Response(JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ memories: [{ ...turn, kind: "fact", importance: 3, about: "him" }] }) } }],
        }), { status: 200 }))) as unknown as typeof fetch,
      knownText: null,
    });
  }
  assertEquals(writes.length, 1, `one row, not two: ${JSON.stringify(writes)}`);
});

Deno.test("a fact said in two sentences in one turn is one name row and one city row", async () => {
  // The other half of the same live failure: «أختي اسمها منة» then «وهي ساكنة في إسكندرية» is one
  // person with two facts, so it must land as exactly two rows - never two rows for the name.
  const writes: { content: string; key: string }[] = [];
  let stored: { content: string }[] = [];
  const store = {
    rpc: (name: string, params: Record<string, unknown>) => {
      if (name === "suly_memory_write") {
        writes.push({ content: String(params.p_content ?? ""), key: String(params.p_memory_key ?? "") });
        stored = [...stored, { content: String(params.p_content ?? "") }];
        return Promise.resolve({ data: "row-1", error: null });
      }
      if (name === "suly_account_memory_read") return Promise.resolve({ data: stored, error: null });
      return Promise.resolve({ data: null, error: null });
    },
  };
  await rememberWhatMatters(store as never, {
    userId: "u1",
    message: "أختي اسمها منة، وهي ساكنة في إسكندرية",
    answer: "تمام.",
    conversationId: "c1",
    surface: "site",
    model: "m",
    endpoint: "https://provider.example/v1/chat/completions",
    key: "k",
    fetchImpl: (() =>
      Promise.resolve(new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              memories: [
                { content: "أخته اسمها منة", subject: "أخته", attribute: "الاسم", span: "أختي اسمها منة", attribution: "أختي اسمها منة", kind: "fact", importance: 4, about: "him" },
                { content: "أخته تُدعى منة", subject: "أخته", attribute: "العائلة", span: "اسمها منة", attribution: "اسمها منة", kind: "fact", importance: 3, about: "him" },
                { content: "أخته ساكنة في إسكندرية", subject: "أخته", attribute: "المدينة", span: "ساكنة في إسكندرية", attribution: "ساكنة في إسكندرية", kind: "fact", importance: 4, about: "him" },
              ],
            }),
          },
        }],
      }), { status: 200 }))) as unknown as typeof fetch,
    knownText: null,
  });
  assertEquals(writes.length, 2, `one name row and one city row: ${JSON.stringify(writes)}`);
  assertEquals(writes.filter((write) => write.content.includes("منة")).length, 1, "one row for the name");
  assertEquals(writes.filter((write) => write.content.includes("إسكندرية")).length, 1, "one row for the city");
});

Deno.test("settling never writes a fact the account already has", async () => {
  // Measured live on site-chat v42 at 23:35: «أنا عندي أخت اسمها منة» then «أختي اسمها منة» left two
  // rows, fact:family-منة and fact:name-منة, because the settle ran before the comparison and wrote
  // the second turn's fact into the stamp's row without asking whether it was already there.
  const calls: string[] = [];
  const store = {
    rpc: (name: string, params: Record<string, unknown>) => {
      calls.push(name);
      if (name === "suly_account_memory_read") {
        // The account already has the fact, and the stamp holds this turn's own sentence.
        return Promise.resolve({
          data: [{ content: "عنده أخت اسمها منة" }, { content: "أختي اسمها منة" }],
          error: null,
        });
      }
      if (name === "suly_memory_stamp_drop") return Promise.resolve({ data: true, error: null });
      return Promise.resolve({ data: "row-1", error: null });
    },
  };
  await rememberWhatMatters(store as never, {
    userId: "u1",
    message: "أختي اسمها منة",
    answer: "تمام.",
    conversationId: "c1",
    surface: "site",
    model: "m",
    endpoint: "https://provider.example/v1/chat/completions",
    key: "k",
    stampId: "stamp-1",
    fetchImpl: (() =>
      Promise.resolve(new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              memories: [{
                content: "عنده أخت اسمها منة",
                subject: "أخته",
                attribute: "الاسم",
                span: "أختي اسمها منة", attribution: "أختي اسمها منة",
                kind: "fact",
                importance: 4,
                about: "him",
              }],
            }),
          },
        }],
      }), { status: 200 }))) as unknown as typeof fetch,
    knownText: null,
  });
  assertEquals(calls.includes("suly_memory_settle"), false, `settle must not run: ${JSON.stringify(calls)}`);
  assertEquals(calls.includes("suly_memory_write"), false, `and nothing is written again: ${JSON.stringify(calls)}`);
  // The stamp stays. It is the row the reply's save claim rests on, and deleting it after the
  // sentence is what made «سجّلت» a lie on 19 Dec (f980820b: the sentence, zero rows).
  assertEquals(calls.includes("suly_memory_stamp_drop"), false, `the stamp is kept: ${JSON.stringify(calls)}`);
});

Deno.test("a stamp holding the whole sentence does not swallow the facts inside it", async () => {
  // Measured live on site-chat v37 at 23:17: «أختي اسمها منة، وهي ساكنة في إسكندرية» stored the city
  // and lost the name, because the stamp row held the sentence and the name looked already stored.
  const writes: { name: string; key: string; content: string }[] = [];
  let stored: { content: string }[] = [{ content: "أختي اسمها منة، وهي ساكنة في إسكندرية" }];
  const store = {
    rpc: (name: string, params: Record<string, unknown>) => {
      if (name === "suly_memory_settle") {
        writes.push({
          name,
          key: String(params.p_memory_key ?? ""),
          content: String(params.p_content ?? ""),
        });
        stored = [...stored, { content: String(params.p_content ?? "") }];
        return Promise.resolve({ data: "row-1", error: null });
      }
      if (name === "suly_memory_write") {
        writes.push({
          name,
          key: String(params.p_memory_key ?? ""),
          content: String(params.p_content ?? ""),
        });
        stored = [...stored, { content: String(params.p_content ?? "") }];
        return Promise.resolve({ data: "row-2", error: null });
      }
      if (name === "suly_account_memory_read") return Promise.resolve({ data: stored, error: null });
      return Promise.resolve({ data: null, error: null });
    },
  };
  await rememberWhatMatters(store as never, {
    userId: "u1",
    message: "أختي اسمها منة، وهي ساكنة في إسكندرية",
    answer: "تمام.",
    conversationId: "c1",
    surface: "site",
    model: "m",
    endpoint: "https://provider.example/v1/chat/completions",
    key: "k",
    stampId: "stamp-1",
    fetchImpl: (() =>
      Promise.resolve(new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              memories: [
                { content: "أخته اسمها منة", subject: "أخته", attribute: "الاسم", span: "أختي اسمها منة", attribution: "أختي اسمها منة", kind: "fact", importance: 4, about: "him" },
                { content: "أخته ساكنة في إسكندرية", subject: "أخته", attribute: "المدينة", span: "ساكنة في إسكندرية", attribution: "ساكنة في إسكندرية", kind: "fact", importance: 4, about: "him" },
              ],
            }),
          },
        }],
      }), { status: 200 }))) as unknown as typeof fetch,
    knownText: null,
  });
  assertEquals(writes.length, 2, `the name settled and the city written: ${JSON.stringify(writes)}`);
  assertEquals(writes[0].name, "suly_memory_settle", "the first fact takes the row the stamp wrote");
  assertEquals(writes[0].content.includes("منة"), true, "and it is the name");
  assertEquals(writes[1].name, "suly_memory_write", "the second fact is a normal write");
  assertEquals(writes[1].content.includes("إسكندرية"), true, "and it is the city");
});

Deno.test("the loop's row and the pipeline's row for one turn are one fact", async () => {
  // Reported live at 22:52 by the capabilities lane: a loop turn wrote 8683435c «يحب القهوة السادة»
  // under fact:other-الحساب-صاحب-قهو, and the ordinary post-turn pipeline wrote 53058d55
  // «هو بيحب القهوة السادة.» under fact:السادة-القهوة-بيحب eighteen seconds later.
  const writes: string[] = [];
  let stored: { content: string }[] = [];
  const store = {
    rpc: (name: string, params: Record<string, unknown>) => {
      if (name === "suly_memory_write") {
        writes.push(String(params.p_memory_key ?? ""));
        stored = [...stored, { content: String(params.p_content ?? "") }];
        return Promise.resolve({ data: "row-1", error: null });
      }
      if (name === "suly_account_memory_read") return Promise.resolve({ data: stored, error: null });
      return Promise.resolve({ data: null, error: null });
    },
  };
  const write = (content: string, subject: string, attribute: string): typeof fetch =>
    (() =>
      Promise.resolve(new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              memories: [{ content, subject, attribute, span: "أنا بحب القهوة السادة", attribution: "أنا بحب القهوة السادة", kind: "preference", importance: 4, about: "him" }],
            }),
          },
        }],
      }), { status: 200 }))) as unknown as typeof fetch;

  // The loop's write, then the pipeline's write for the same turn.
  for (
    const [content, subject, attribute] of [
      ["يحب القهوة السادة", "الحساب صاحب قهو", "القهوة السادة"],
      ["هو بيحب القهوة السادة.", "السادة القهوة بيحب", "بيحب"],
    ] as const
  ) {
    await rememberWhatMatters(store as never, {
      userId: "u1",
      message: "خلي بالك، أنا بحب القهوة السادة",
      answer: "تمام.",
      conversationId: "c1",
      surface: "site",
      model: "m",
      endpoint: "https://provider.example/v1/chat/completions",
      key: "k",
      fetchImpl: write(content, subject, attribute),
      knownText: null,
    });
  }
  assertEquals(writes.length, 1, `one row for one taste: ${JSON.stringify(writes)}`);
});

Deno.test("the same fact written by two passes over one turn is one row", async () => {
  // Measured live at 22:52 on v122/v35: the reply's pass wrote fact:city-الحساب-صاحب «يسكن في طنطا»,
  // and the queued second pass wrote fact:city-مكانه with the same words thirty seconds later. The
  // subject was named differently, so the subject check kept the second row alive.
  const writes: string[] = [];
  let stored: { content: string }[] = [];
  const store = {
    rpc: (name: string, params: Record<string, unknown>) => {
      if (name === "suly_memory_write") {
        writes.push(String(params.p_memory_key ?? ""));
        stored = [...stored, { content: String(params.p_content ?? "") }];
        return Promise.resolve({ data: "row-1", error: null });
      }
      if (name === "suly_account_memory_read") return Promise.resolve({ data: stored, error: null });
      return Promise.resolve({ data: null, error: null });
    },
  };
  const pass = (subject: string): typeof fetch =>
    (() =>
      Promise.resolve(new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              memories: [{
                content: "يسكن في طنطا",
                subject,
                attribute: "المدينة",
                span: "أنا ساكن في طنطا", attribution: "أنا ساكن في طنطا",
                kind: "fact",
                importance: 4,
                about: "him",
              }],
            }),
          },
        }],
      }), { status: 200 }))) as unknown as typeof fetch;

  for (const subject of ["الحساب صاحب", "مكانه"]) {
    await rememberWhatMatters(store as never, {
      userId: "u1",
      message: "أنا ساكن في طنطا",
      answer: "تمام.",
      conversationId: "c1",
      surface: "site",
      model: "m",
      endpoint: "https://provider.example/v1/chat/completions",
      key: "k",
      fetchImpl: pass(subject),
      knownText: null,
    });
  }
  assertEquals(writes.length, 1, `one row for one city: ${JSON.stringify(writes)}`);
});

Deno.test("naming a thing two ways in one turn is one fact", async () => {
  // Measured live on 15 Dec, site-chat v32: one sentence about a sister's name wrote two rows,
  // fact:name-أخته-منة and fact:family-منة, because the model called the predicate «الاسم» once and
  // «العائلة» once, and «اسمها» and «تُدعى» shared no word after stemming.
  const writes: string[] = [];
  let stored: string[] = [];
  const store = {
    rpc: (name: string, params: Record<string, unknown>) => {
      if (name === "suly_memory_write") {
        writes.push(String(params.p_content ?? ""));
        stored = [...stored, String(params.p_content ?? "")];
        return Promise.resolve({ data: "row-1", error: null });
      }
      if (name === "suly_account_memory_read") {
        return Promise.resolve({ data: stored.map((content) => ({ content })), error: null });
      }
      return Promise.resolve({ data: null, error: null });
    },
  };
  await rememberWhatMatters(store as never, {
    userId: "u1",
    message: "أنا عندي أخت اسمها منة، ساكنة في إسكندرية، وبتحب المشمش",
    answer: "تمام.",
    conversationId: "c1",
    surface: "site",
    model: "m",
    endpoint: "https://provider.example/v1/chat/completions",
    key: "k",
    fetchImpl: (() =>
      Promise.resolve(new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              memories: [
                { content: "لديه أخت اسمها منة", subject: "أخته منة", attribute: "الاسم", span: "اسمها منة", attribution: "اسمها منة", kind: "fact", importance: 4, about: "him" },
                { content: "لديه أخت تُدعى منة", subject: "منة", attribute: "العائلة", span: "اسمها منة", attribution: "اسمها منة", kind: "fact", importance: 3, about: "him" },
              ],
            }),
          },
        }],
      }), { status: 200 }))) as unknown as typeof fetch,
    knownText: null,
  });
  assertEquals(writes.length, 1, `one row for one name: ${JSON.stringify(writes)}`);
});

Deno.test("a fact outside the eight categories is stored, and two phrasings are one row", async () => {
  // The vocabulary cannot name everything: a fear, a promise, a pet, a religion, a deadline. Those
  // must still be stored, and the second way of saying the same one must not sit beside it.
  const keys: string[] = [];
  const capture = {
    rpc: (name: string, params: Record<string, unknown>) => {
      if (name === "suly_memory_write") keys.push(String(params.p_memory_key ?? ""));
      if (name === "suly_account_memory_read") return Promise.resolve({ data: [], error: null });
      return Promise.resolve({ data: "row-1", error: null });
    },
  };
  const fear = (content: string, attribute: string): typeof fetch =>
    (() =>
      Promise.resolve(
        new Response(JSON.stringify({
          choices: [{
            message: {
              content: JSON.stringify({
                memories: [{
                  content,
                  kind: "fact",
                  importance: 4,
                  about: "him",
                  subject: "هو",
                  attribute,
                  span: content, attribution: content,
                }],
              }),
            },
          }],
        }), { status: 200 }),
      )) as unknown as typeof fetch;

  for (const [content, attribute] of [["بيخاف من المرتفعات.", "الخوف"], ["عنده خوف كبير من الأماكن العالية.", "خوف"]] as const) {
    await rememberWhatMatters(capture as never, {
      userId: "u1",
      message: content,
      answer: "تمام.",
      conversationId: "c1",
      surface: "site",
      model: "m",
      endpoint: "https://provider.example/v1/chat/completions",
      key: "k",
      fetchImpl: fear(content, attribute),
      knownText: null,
    });
  }
  assertEquals(keys.length, 2, "an uncategorised fact is still stored, not dropped for being off-list");
  assertEquals(keys[0], keys[1], "the same fear said twice is one row, whatever the value says");
});

Deno.test("a row with no subject and no attribute has no key, so it is not stored", async () => {
  // The length floor was deleted on 16 Dec and the row's identity replaced it: «بجد» has nothing to be
  // about and no property, so it cannot be placed in the store. The judgement decides a row is worth
  // writing; what the writer needs is a key.
  const memories = await extractTurnMemories(
    (() =>
      Promise.resolve(new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ memories: [{ content: "بجد", kind: "note", importance: 1, about: "him" }] }) } }],
      }), { status: 200 }))) as unknown as JudgementFetch,
    "https://provider.example/v1/chat/completions",
    "key",
    { message: "أنا ساكن في طنطا", answer: "تمام", model: "m" },
  );
  assertEquals(memories.length, 0, JSON.stringify(memories));
});

Deno.test("a reminder he asked for is a request, not a fact about him", async () => {
  // Measured in his account on 16 Dec: «خطته أن يتصل بوالدته بعد أربع دقائق» was a reminder request
  // stored as a fact, and she recited it back to him at 01:16.
  const memories = await extractTurnMemories(
    (() =>
      Promise.resolve(new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              memories: [{
                content: "خطته أن يتصل بوالدته بعد أربع دقائق",
                kind: "event",
                importance: 3,
                about: "him",
                subject: "هو",
                attribute: "الخطة",
                span: "أتصل بوالدتي", attribution: "أتصل بوالدتي",
              }],
            }),
          },
        }],
      }), { status: 200 }))) as unknown as JudgementFetch,
    "https://provider.example/v1/chat/completions",
    "key",
    { message: "فكريني بعد أربع دقايق أتصل بوالدتي", answer: "تمام", model: "m" },
  );
  assertEquals(memories.length, 0, JSON.stringify(memories));
});

Deno.test("a standing fact said inside a reminder request is still kept", async () => {
  const memories = await extractTurnMemories(
    (() =>
      Promise.resolve(new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              memories: [{
                content: "يسكن في طنطا",
                kind: "fact",
                importance: 4,
                about: "him",
                subject: "هو",
                attribute: "المدينة",
                span: "أنا ساكن في طنطا", attribution: "أنا ساكن في طنطا",
              }],
            }),
          },
        }],
      }), { status: 200 }))) as unknown as JudgementFetch,
    "https://provider.example/v1/chat/completions",
    "key",
    { message: "فكريني بعد شوية، وأنا ساكن في طنطا", answer: "تمام", model: "m" },
  );
  assertEquals(memories.length, 1, JSON.stringify(memories));
});

Deno.test("one row holding two facts is stored as the judgement wrote it, and the count is the measurement", async () => {
  // The live row in his account: fact:أختي-إسكندرية-اسمها-منة-وساكنة held a name and a city, so a
  // question about either was answered with both. The splitter that cut this row in two on «و» was
  // deleted on 16 Dec: measured over his last 14 real messages it changed no outcome, because the model
  // already returns two memories where there are two facts. What replaces it is the instruction (one
  // fact per row) and a count of how often the judgement reads one sentence as one fact. The writer
  // stores what the judgement wrote and never guesses at the boundary.
  const memories = await extractTurnMemories(
    (() =>
      Promise.resolve(new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              memories: [{
                content: "أختي اسمها منة وساكنة في إسكندرية",
                kind: "fact",
                importance: 4,
                about: "him",
                subject: "أخته",
                attribute: "الاسم",
                span: "أختي اسمها منة وساكنة في إسكندرية", attribution: "أختي اسمها منة وساكنة في إسكندرية",
              }],
            }),
          },
        }],
      }), { status: 200 }))) as unknown as JudgementFetch,
    "https://provider.example/v1/chat/completions",
    "key",
    { message: "أختي اسمها منة وساكنة في إسكندرية", answer: "تمام", model: "m" },
  );
  assertEquals(memories.length, 1, `stored as written, not split: ${JSON.stringify(memories)}`);
  assertEquals(memories[0].content, "أختي اسمها منة وساكنة في إسكندرية", JSON.stringify(memories));
});

Deno.test("the transcription marker never reaches a stored fact", async () => {
  // Measured in his own account on 16 Dec: a voice note was stored with the marker in front, and the
  // row reached the block, so the marker was read back to her as part of a fact about him.
  const memories = await extractTurnMemories(
    (() =>
      Promise.resolve(new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              memories: [{
                content: "[رسالة صوتية من صاحب الحساب، مفرّغة إلى نص] انا ساكن في طنطة وبحب القهوة السادة",
                kind: "preference",
                importance: 4,
                about: "him",
                subject: "هو",
                attribute: "السكن",
                span: "انا ساكن في طنطة وبحب القهوة السادة", attribution: "انا ساكن في طنطة وبحب القهوة السادة",
              }],
            }),
          },
        }],
      }), { status: 200 }))) as unknown as JudgementFetch,
    "https://provider.example/v1/chat/completions",
    "key",
    { message: "انا ساكن في طنطة وبحب القهوة السادة", answer: "تمام", model: "m" },
  );
  assertEquals(memories.length, 1, JSON.stringify(memories));
  assertEquals(memories[0].content.startsWith("["), false, memories[0].content);
  assertEquals(memories[0].content.includes("مفرّغة"), false, memories[0].content);
  assert(memories[0].content.includes("انا ساكن في طنطة"), memories[0].content);
});

Deno.test("a marker with nothing under it stores nothing", async () => {
  const memories = await extractTurnMemories(
    (() =>
      Promise.resolve(new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              memories: [{ content: "[رسالة صوتية من صاحب الحساب، مفرّغة إلى نص]", kind: "note", importance: 1, about: "him" }],
            }),
          },
        }],
      }), { status: 200 }))) as unknown as JudgementFetch,
    "https://provider.example/v1/chat/completions",
    "key",
    { message: "انا ساكن في طنطة وبحب القهوة السادة", answer: "تمام", model: "m" },
  );
  assertEquals(memories.length, 0, JSON.stringify(memories));
});

Deno.test("an English command is not a fact about an Arabic-speaking account", async () => {
  // Measured live on 15 Dec: «فكريني بعد عشر دقايق أشرب مياه» left the row «Set a reminder for the
  // user in 10 minutes to drink water» - English, and an instruction rather than anything true.
  const memories = await extractTurnMemories(
    (() =>
      Promise.resolve(new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              memories: [{
                content: "Set a reminder for the user in 10 minutes to drink water",
                kind: "note",
                importance: 2,
                about: "him",
                subject: "هو",
                attribute: "التذكير",
                span: "بعد عشر دقايق", attribution: "بعد عشر دقايق",
              }],
            }),
          },
        }],
      }), { status: 200 }))) as unknown as JudgementFetch,
    "https://provider.example/v1/chat/completions",
    "key",
    { message: "فكريني بعد عشر دقايق أشرب مياه", answer: "تمام", model: "m" },
  );
  assertEquals(memories.length, 0, `nothing in his memory in another language: ${JSON.stringify(memories)}`);
});

Deno.test("his language is kept when he speaks it", async () => {
  const memories = await extractTurnMemories(
    (() =>
      Promise.resolve(new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              memories: [{
                content: "بيحب يشرب مياه كتير",
                kind: "fact",
                importance: 2,
                about: "him",
                subject: "هو",
                attribute: "التفضيل",
                span: "بشرب مياه كتير", attribution: "بشرب مياه كتير",
              }],
            }),
          },
        }],
      }), { status: 200 }))) as unknown as JudgementFetch,
    "https://provider.example/v1/chat/completions",
    "key",
    { message: "أنا بشرب مياه كتير", answer: "تمام", model: "m" },
  );
  assertEquals(memories.length, 1);
});

Deno.test("a judgement that the provider refused leaves a record instead of vanishing", async () => {
  const failures: { status: number | null; reason: string }[] = [];
  const usages: unknown[] = [];
  const fetchImpl = (() => Promise.resolve(new Response("quota", { status: 402 }))) as unknown as JudgementFetch;
  const memories = await extractTurnMemories(fetchImpl, "https://gateai.online/api/v1/chat/completions", "key", {
    message: "أنا ساكن في طنطا",
    answer: "تمام",
    model: "gpt-6-luna",
    onUsage: (usage) => usages.push(usage),
    onFailure: (info) => failures.push({ status: info.status, reason: info.reason }),
  });
  assertEquals(memories, []);
  assertEquals(usages.length, 0, "a refused call did not cost anything");
  assertEquals(failures.length, 1);
  assertEquals(failures[0].status, 402);
  assertEquals(failures[0].reason, "judgement_http_402");
});

Deno.test("the same fact in three phrasings is one row", async () => {
  // Measured on 15 Dec: the identical fact sent twice left «أخته اسمها منة.» beside «لديه أخت اسمها
  // منة.», because the key came from whatever the model called the subject that time. The category is
  // ours now, and a row the account already holds is not written again.
  const phrasings = [
    { content: "أخته اسمها منة.", subject: "أخته منة", attribute: "الاسم", span: "اسمها منة", attribution: "اسمها منة" },
    { content: "لديه أخت اسمها منة.", subject: "أخته", attribute: "اسمها", span: "اسمها منة", attribution: "اسمها منة" },
    { content: "اسم أخته منة.", subject: "أخته منة", attribute: "الاسم", span: "اسمها منة", attribution: "اسمها منة" },
  ];
  const writes: string[] = [];
  let stored: string[] = [];
  const store = {
    rpc: (name: string, params: Record<string, unknown>) => {
      if (name === "suly_memory_write") {
        writes.push(String(params.p_content ?? ""));
        stored = [...stored, String(params.p_content ?? "")];
        return Promise.resolve({ data: "row-1", error: null });
      }
      if (name === "suly_account_memory_read") {
        return Promise.resolve({ data: stored.map((content) => ({ content })), error: null });
      }
      return Promise.resolve({ data: null, error: null });
    },
  };
  for (const phrasing of phrasings) {
    await rememberWhatMatters(store as never, {
      userId: "u1",
      message: "أنا عندي أخت اسمها منة",
      answer: "تمام.",
      conversationId: "c1",
      surface: "site",
      model: "m",
      endpoint: "https://provider.example/v1/chat/completions",
      key: "k",
      fetchImpl: (() =>
        Promise.resolve(new Response(JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ memories: [{ ...phrasing, kind: "fact", importance: 3, about: "him" }] }) } }],
        }), { status: 200 }))) as unknown as typeof fetch,
      knownText: null,
    });
  }
  assertEquals(writes.length, 1, `one row, not three: ${JSON.stringify(writes)}`);
});

Deno.test("a paraphrase is stored when the span it cites is in his message", async () => {
  // The live loss this fixes, measured on his own account on 16 Dec: «أنا ساكن في طنطة وبشتغل مهندس
  // ارمغيات» produced «يعمل مهندساً» and the word-overlap test dropped it - «مهندساً» is not «مهندس»
  // and «يعمل» is not «بشتغل» - which is why his memory has no job row. The span «بشتغل مهندس» is his.
  const memories = await extractTurnMemories(
    judgement([
      {
        content: "يعمل مهندساً.",
        kind: "fact",
        importance: 5,
        about: "him",
        subject: "هو",
        attribute: "الشغل",
        span: "بشتغل مهندس", attribution: "بشتغل مهندس",
      },
    ]) as unknown as JudgementFetch,
    "https://provider.example/v1/chat/completions",
    "key",
    { message: "أنا ساكن في طنطة وبشتغل مهندس ارمغيات وبحب القهوة السادة", answer: "تمام", model: "m" },
  );
  assertEquals(memories.length, 1, JSON.stringify(memories));
  assertEquals(memories[0].content, "يعمل مهندساً.");
});

Deno.test("a fact whose span is not in his message is not stored", async () => {
  // An invented fact has no span to cite. The citation is the evidence, so a span that is not in the
  // message is refused whatever the row says.
  const memories = await extractTurnMemories(
    judgement([
      {
        content: "عنده كلب اسمه زيكو.",
        kind: "fact",
        importance: 3,
        about: "him",
        subject: "هو",
        attribute: "الحيوان",
        span: "عندي كلب اسمه زيكو", attribution: "عندي كلب اسمه زيكو",
      },
    ]) as unknown as JudgementFetch,
    "https://provider.example/v1/chat/completions",
    "key",
    { message: "أنا ساكن في طنطة وبشتغل مهندس", answer: "تمام", model: "m" },
  );
  assertEquals(memories.length, 0, JSON.stringify(memories));
});

Deno.test("a row with no span cited is not stored", async () => {
  const memories = await extractTurnMemories(
    judgement([
      { content: "يسكن في طنطا", kind: "fact", importance: 4, about: "him", subject: "هو", attribute: "المدينة" },
    ]) as unknown as JudgementFetch,
    "https://provider.example/v1/chat/completions",
    "key",
    { message: "أنا ساكن في طنطا", answer: "تمام", model: "m" },
  );
  assertEquals(memories.length, 0, JSON.stringify(memories));
});

Deno.test("a weather sentence the judgement reads nothing from stores nothing", async () => {
  // Measured live on 1ec8593c at 08:29 EET on a throwaway account: the filler «الجو في طنطا حلو» became
  // «يسكن في طنطا». The attribution check that was added for it is gone - it was a containment test
  // that accepted any two characters and dropped true facts - so what stops this now is the judgement
  // reading nothing from a sentence that is not about him, and the row carrying its citation so the
  // next reader can see what it was built from. This asserts the pipeline end of that: nothing read,
  // nothing stored. The judgement's own reading was measured on the lane at temperature 0.
  const memories = await extractTurnMemories(
    judgement([]) as unknown as JudgementFetch,
    "https://provider.example/v1/chat/completions",
    "key",
    { message: "الجو في طنطا حلو", answer: "تمام", model: "m" },
  );
  assertEquals(memories.length, 0, `nothing he did not say about himself: ${JSON.stringify(memories)}`);
});

Deno.test("the prompt's own example pair is stored, with the sentence it was read from as its citation", async () => {
  // «أنا ساكن في طنطة وبشتغل مهندس» -> «يسكن في طنطة», span «ساكن في طنطة». Under the attribution check
  // this was DROPPED: «أنا ساكن» is not inside «ساكن في طنطة», so the pair the instruction itself gives
  // as the example failed its own test, and a true fact he stated plainly was silently lost. One field
  // and one check: the sentence is in his message, so the row is stored and carries it.
  const memories = await extractTurnMemories(
    judgement([
      {
        content: "يسكن في طنطة",
        kind: "fact",
        importance: 5,
        about: "him",
        subject: "هو",
        attribute: "السكن",
        span: "ساكن في طنطة",
      },
    ]) as unknown as JudgementFetch,
    "https://provider.example/v1/chat/completions",
    "key",
    { message: "أنا ساكن في طنطة وبشتغل مهندس", answer: "تمام", model: "m" },
  );
  assertEquals(memories.length, 1, JSON.stringify(memories));
  assertEquals(memories[0].span, "ساكن في طنطة", "the row does not carry the sentence it was read from");
});

Deno.test("a fact his own sentence attributes to him is stored", async () => {
  const memories = await extractTurnMemories(
    judgement([
      {
        content: "يسكن في طنطا",
        kind: "fact",
        importance: 5,
        about: "him",
        subject: "هو",
        attribute: "السكن",
        span: "أنا ساكن في طنطا",
        attribution: "أنا ساكن",
      },
    ]) as unknown as JudgementFetch,
    "https://provider.example/v1/chat/completions",
    "key",
    { message: "أنا ساكن في طنطا", answer: "تمام", model: "m" },
  );
  assertEquals(memories.length, 1, JSON.stringify(memories));
  assertEquals(memories[0].content, "يسكن في طنطا");
});

Deno.test("a stored fact carries the message it was read from and the words inside it", async () => {
  // The proactive lane's review, 16 Dec: the citation is a reference that can be looked at - the
  // message's id plus a verified excerpt - and never a copy of the message. The store verifies it
  // against that message on this account; the writer's job is to hand over the id it knows and the
  // span it was given, and to hand over nothing it does not know.
  const params: Record<string, unknown>[] = [];
  const store = {
    rpc: (name: string, values: Record<string, unknown>) => {
      if (name === "suly_memory_write") params.push(values);
      if (name === "suly_account_memory_read") return Promise.resolve({ data: [], error: null });
      return Promise.resolve({ data: "row-1", error: null });
    },
  };
  await rememberWhatMatters(store as never, {
    userId: "u1",
    message: "أنا ساكن في طنطة وبشتغل مهندس ارمغيات",
    answer: "تمام.",
    conversationId: "c1",
    surface: "site",
    messageId: "msg-1",
    model: "m",
    endpoint: "https://provider.example/v1/chat/completions",
    key: "k",
    fetchImpl: judgement([
      {
        content: "يسكن في طنطا",
        kind: "fact",
        importance: 5,
        about: "him",
        subject: "هو",
        attribute: "السكن",
        span: "أنا ساكن في طنطة",
      },
    ]) as unknown as JudgementFetch,
    knownText: null,
  });
  assertEquals(params.length, 1, JSON.stringify(params));
  assertEquals(params[0].p_source_message_id, "msg-1");
  assertEquals(params[0].p_source_excerpt, "أنا ساكن في طنطة", "the sentence, not the message");
});

Deno.test("a turn with no message id stores the fact with no citation, and guesses none", async () => {
  const params: Record<string, unknown>[] = [];
  const store = {
    rpc: (name: string, values: Record<string, unknown>) => {
      if (name === "suly_memory_write") params.push(values);
      if (name === "suly_account_memory_read") return Promise.resolve({ data: [], error: null });
      return Promise.resolve({ data: "row-1", error: null });
    },
  };
  await rememberWhatMatters(store as never, {
    userId: "u1",
    message: "أنا ساكن في طنطا",
    answer: "تمام.",
    conversationId: "c1",
    surface: "site",
    model: "m",
    endpoint: "https://provider.example/v1/chat/completions",
    key: "k",
    fetchImpl: judgement([
      {
        content: "يسكن في طنطا",
        kind: "fact",
        importance: 5,
        about: "him",
        subject: "هو",
        attribute: "السكن",
        span: "أنا ساكن في طنطا",
      },
    ]) as unknown as JudgementFetch,
    knownText: null,
  });
  assertEquals(params.length, 1, JSON.stringify(params));
  assertEquals(params[0].p_source_message_id, null, "no id is invented from the conversation");
  assertEquals(params[0].p_source_excerpt, "أنا ساكن في طنطا");
});

Deno.test("the transcription envelope never becomes the citation", async () => {
  // A recording arrives with the marker in front of his words. The citation is what he said, so the
  // marker is stripped before it is handed to the store, which refuses it on its own as well.
  const params: Record<string, unknown>[] = [];
  const store = {
    rpc: (name: string, values: Record<string, unknown>) => {
      if (name === "suly_memory_write") params.push(values);
      if (name === "suly_account_memory_read") return Promise.resolve({ data: [], error: null });
      return Promise.resolve({ data: "row-1", error: null });
    },
  };
  await rememberWhatMatters(store as never, {
    userId: "u1",
    message: "[رسالة صوتية من صاحب الحساب، مفرّغة إلى نص] أنا ساكن في طنطا",
    answer: "تمام.",
    conversationId: "c1",
    surface: "telegram",
    messageId: "msg-2",
    model: "m",
    endpoint: "https://provider.example/v1/chat/completions",
    key: "k",
    fetchImpl: judgement([
      {
        content: "يسكن في طنطا",
        kind: "fact",
        importance: 5,
        about: "him",
        subject: "هو",
        attribute: "السكن",
        span: "[رسالة صوتية من صاحب الحساب، مفرّغة إلى نص] أنا ساكن في طنطا",
      },
    ]) as unknown as JudgementFetch,
    knownText: null,
  });
  assertEquals(params.length, 1, JSON.stringify(params));
  assertEquals(params[0].p_source_excerpt, "أنا ساكن في طنطا", String(params[0].p_source_excerpt));
});

// A question stored as a fact is a sentence he asked, loaded into every later turn as something he
// said about himself. Measured 22 Dec: the row the benchmark pointed at was a stamp note that never
// loads, and no fact row in the table was a question - so this is a net for the shape that would
// become one, and it is drawn at the question mark at the end, not at a question word at the start.
Deno.test("a question the judgement hands back is not written as a fact", async () => {
  // The question carries an identity and a span that really is in his message, so it passes every
  // net the extraction already has: the question mark at the end is the only thing left between it
  // and a stored fact.
  const calls: string[] = [];
  await rememberWhatMatters(store(calls) as never, {
    userId: "u1",
    message: "اسم أختي إيه وفين ساكنة؟",
    answer: "أختك اسمها منة، وساكنة في إسكندرية.",
    conversationId: "c1",
    surface: "site",
    model: "m",
    endpoint: "https://provider.example/v1/chat/completions",
    key: "k",
    fetchImpl: judgement([
      {
        // Written back in the third person, the way the judgement writes every row: it no longer
        // equals his message, so the stamp rule cannot catch it - only the question mark can.
        content: "أخته اسمها إيه وفين ساكنة؟",
        kind: "fact",
        importance: 4,
        subject: "هو",
        attribute: "الأخت",
        span: "اسم أختي إيه وفين ساكنة",
      },
    ]),
  } as never);
  assertEquals(calls.filter((call) => call.includes("؟")), [], `a question was written: ${calls.join(",")}`);

  // And a real fact from a real turn still goes in, so the net is not a wall.
  const second: string[] = [];
  await rememberWhatMatters(store(second) as never, {
    userId: "u1",
    message: "أنا عندي أخت اسمها منة، ساكنة في إسكندرية",
    answer: "تمام.",
    conversationId: "c1",
    surface: "site",
    model: "m",
    endpoint: "https://provider.example/v1/chat/completions",
    key: "k",
    fetchImpl: judgement([
      {
        content: "أخته اسمها منة",
        kind: "fact",
        importance: 3,
        subject: "هو",
        attribute: "الأخت",
        span: "عندي أخت اسمها منة",
      },
    ]),
  } as never);
  const writes = second.filter((call) => call.startsWith("suly_memory_write:"));
  assertEquals(writes.length, 1, second.join(","));
  assert(writes[0].includes("منة"), second.join(","));
});

// The kind the judgement declares is kept, and one it did not mean to declare is decided by the row's
// own identity instead of falling to `note` in silence. Measured 22 Dec: 34 rows in the table carry
// kind `note` with a `fact:` key - the judgement said fact and the row landed as a note.
Deno.test("a kind the judgement did not mean is decided by the row, not by a silent default", () => {
  const withIdentity = (kind: unknown) =>
    parseMemories(JSON.stringify({
      memories: [{ content: "أخته اسمها منة", kind, importance: 3, subject: "هو", attribute: "الاسم", span: "منة" }],
    }))[0]?.kind;
  const withoutIdentity = (kind: unknown) =>
    parseMemories(JSON.stringify({
      memories: [{ content: "أخته اسمها منة", kind, importance: 3, span: "منة" }],
    }))[0]?.kind;
  // Declared values are kept, including one that arrives with a space around it.
  assertEquals(withIdentity("fact"), "fact");
  assertEquals(withIdentity(" fact "), "fact");
  assertEquals(withIdentity("preference"), "preference");
  // A declared value with a space around it is still declared: without the normalisation it fell to
  // the identity rule and became a fact, which is a preference silently promoted.
  assertEquals(withIdentity(" preference "), "preference");
  // A value outside the four is not a note when the row names its subject and attribute.
  assertEquals(withIdentity("حقيقة"), "fact");
  // And it is a note when the row carries no identity, which is what a note is.
  assertEquals(withoutIdentity("حقيقة"), "note");
});

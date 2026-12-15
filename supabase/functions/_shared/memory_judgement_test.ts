import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { rememberWhatMatters } from "./memory_judgement.ts";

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

function judgement(memories: { content: string; kind?: string; importance?: number; about?: string }[]): typeof fetch {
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
    fetchImpl: judgement([{ content: "اسم أخته منة.", kind: "fact", importance: 3, about: "him" }]),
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
    fetchImpl: judgement([{ content: "يعمل طبيب أسنان في المنصورة.", kind: "fact", importance: 4, about: "him" }]),
    knownText: BLOCK,
  });
  assertEquals(calls.length, 1, "the new fact is written");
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
      { content: "يعمل طبيب أسنان في المنصورة.", kind: "fact", importance: 4, about: "him" },
      { content: "طبيب أسنان.", kind: "fact", importance: 3, about: "him" },
    ]),
    knownText: null,
  });
  assertEquals(calls.length, 1, "the shorter row is the same row again");
});

Deno.test("the same subject and attribute is one row, whatever the value says", async () => {
  const keys: string[] = [];
  const capture = {
    rpc: (_name: string, params: Record<string, unknown>) => {
      keys.push(String(params.p_memory_key ?? ""));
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

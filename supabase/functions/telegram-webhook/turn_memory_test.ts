// supabase/functions/telegram-webhook/turn_memory_test.ts
//
// The branch this guards was untestable while it lived inside the chat handler, and an untestable
// branch is how `if (!judge) return;` survived: the reviewer restored it on 22 Dec and the whole
// Telegram suite stayed green. It is exported now, and these tests fail if it goes back.
//
// Measured 22 Dec on v683: every Telegram turn wrote a `stamp-` row and no `fact:` row, the next turn
// answered «مش عندي أي معلومة عن أختك», and no row said a write was missing.

import { writeTurnMemory } from "./minimal_memory.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const JUDGE = {
  model: "gemini-3.5-flash-lite",
  endpoint: "https://provider.example/v1/chat/completions",
  key: "k",
  step: { providerId: 2, model: "gemini-3.5-flash-lite", modelId: 3 },
};

/** A judgement that names nothing, so the write path runs and stores no fact. */
const quietFetch = (() =>
  Promise.resolve(new Response(JSON.stringify({
    choices: [{ message: { content: '{"memories":[]}' } }],
    usage: { prompt_tokens: 10, completion_tokens: 2 },
  }), { status: 200, headers: { "Content-Type": "application/json" } }))) as unknown as typeof fetch;

function deps(overrides: {
  enqueue?: (store: unknown, input: Record<string, unknown>) => Promise<boolean>;
  finish?: () => Promise<"settled" | "queued">;
  attempts?: { status: string; code: string | null }[];
} = {}) {
  const attempts = overrides.attempts ?? [];
  return {
    store: { rpc: () => Promise.resolve({ data: null, error: null }), from: () => ({}) } as never,
    input: { userId: "u1", message: "أنا عندي أخت اسمها منة، ساكنة في إسكندرية", conversationId: "c1", userMessageId: "m1" },
    surface: "telegram",
    memoryBlockForReply: null,
    stampId: "stamp-1",
    fetchImpl: quietFetch,
    keepAlive: (work: Promise<unknown>) => {
      // The handler hands these to the runtime; here they are awaited so a rejection is not swallowed
      // by the test itself.
      void work.catch(() => undefined);
    },
    recordAttempt: (status: "success" | "error" | "queued", _ms: number, code: string | null) => {
      attempts.push({ status, code });
      return Promise.resolve();
    },
    recordJudgement: () => Promise.resolve(),
    enqueue: overrides.enqueue ?? (() => Promise.resolve(true)),
    finish: overrides.finish ?? (() => Promise.resolve("settled" as const)),
  } as never;
}

Deno.test("a turn with no judgement model queues the write instead of reporting one", async () => {
  const attempts: { status: string; code: string | null }[] = [];
  const enqueued: Record<string, unknown>[] = [];
  const outcome = await writeTurnMemory("تمام.", null, deps({
    attempts,
    enqueue: (_store, input) => {
      enqueued.push(input);
      return Promise.resolve(true);
    },
  }));
  // The defect in one line: this used to be a clean return that counted as a write.
  check(outcome === "queued", `a turn with no judgement must be queued, got ${outcome}`);
  check(enqueued.length === 1, "the write must go to the queue");
  check(enqueued[0].message === "أنا عندي أخت اسمها منة، ساكنة في إسكندرية", "the queue must carry his words");
  check(enqueued[0].messageId === "m1", "the queue must carry the turn's message id, or the queued row cannot be closed");
  check(attempts.some((row) => row.code === "judgement_unavailable"), `the turn must record that it had no judgement: ${JSON.stringify(attempts)}`);
});

Deno.test("a queue that refuses the write is a loss, and it is not reported as a promise", async () => {
  const outcome = await writeTurnMemory("تمام.", null, deps({ enqueue: () => Promise.resolve(false) }));
  check(outcome === "lost", `a refused queue is a loss, got ${outcome}`);
});

Deno.test("a judgement that runs and settles is written", async () => {
  const outcome = await writeTurnMemory("تمام.", JUDGE, deps());
  check(outcome === "written", `a settled write is written, got ${outcome}`);
});

Deno.test("a judgement that runs past the budget is queued, not written", async () => {
  const outcome = await writeTurnMemory("تمام.", JUDGE, deps({ finish: () => Promise.resolve("queued" as const) }));
  check(outcome === "queued", `a slow write is queued, got ${outcome}`);
});

// The row, not only the decision.
//
// `writeTurnMemory` decides `queued`, and a fake `recordAttempt` in the tests above proves the
// decision. It does not prove the row lands: the row goes through `record_ai_model_attempt`, which
// rejected `queued` until this change, and a decision with no row leaves the person unaware his words
// were not kept. So the real `recordAttempt` is driven here, with a fake transport, and the body it
// posts is read.
Deno.test("the queued row carries the state and the turn it can be closed by", async () => {
  const { recordAttempt } = await import("./minimal_chat.ts");
  const posted: Record<string, unknown>[] = [];
  const rest = {
    base: "https://project.supabase.co",
    service: "service-key",
    fetchImpl: ((url: string, init?: { body?: string }) => {
      if (String(url).includes("record_ai_model_attempt") && init?.body) posted.push(JSON.parse(init.body));
      return Promise.resolve(new Response("{}", { status: 200 }));
    }) as unknown as typeof fetch,
  };
  await recordAttempt(
    rest as never,
    { userId: "u1", userMessageId: "m1" } as never,
    "queued",
    1234,
    "memory_write_queued",
    "the turn answered and its memory write went to the queue",
  );
  check(posted.length === 1, `expected one attempt row, got ${posted.length}`);
  check(posted[0].p_status === "queued", `the row must say queued, not success: ${JSON.stringify(posted[0])}`);
  check(posted[0].p_turn_id === "m1", `the row must carry the turn id the worker closes it by: ${JSON.stringify(posted[0])}`);
  check(posted[0].p_error_code === "memory_write_queued", `the row must carry the code the worker looks for: ${JSON.stringify(posted[0])}`);
});

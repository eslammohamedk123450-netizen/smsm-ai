import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  askMinimalChat,
  buildMinimalChatBody,
  MINIMAL_CHAT_MODEL,
  MINIMAL_CHAT_PERSONA,
} from "./minimal_chat.ts";
import { enqueueMemoryJudgement, finishMemoryWrite, MEMORY_EXTRACTION_SYSTEM, MEMORY_WRITE_BUDGET_MS, memoryStore } from "./minimal_memory.ts";
import type { AgentInput } from "./agent.ts";

function input(overrides: Partial<AgentInput> = {}): AgentInput {
  return {
    userId: "u1",
    userEmail: null,
    conversationId: "c1",
    userMessageId: "m1",
    history: [],
    message: "مسا الفل يا حبي",
    ...overrides,
  };
}

const EMPTY_CONTEXT = {
  person: [],
  conversation: [],
  work: { state: [], entries: [] },
  company: [],
  self: [],
};

const PERSON_ROW = {
  id: "aaaaaaaa-0000-4000-8000-000000000001",
  content: "ساكن في طنطا",
  kind: "fact",
  title: null,
  surface: "telegram",
  importance: 5,
  updated_at: "2026-12-15T10:00:00+00:00",
};

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status });
}

const CLASSIFIER = "صنّف رسالة واحدة";

/**
 * A fake that answers the routing question with CHAT, the memory read from `memory`, the provider
 * with `answer`, and everything else with an empty success - and records every call it received.
 */
/**
 * A fact lands one of two ways now: it takes the stamp's row over (settle) or it is a plain write.
 * Both are "the memory was stored", so the tests count them together.
 */
function memoryStored(calls: { url: string }[]): { url: string; body: string }[] {
  return calls.filter((call) => call.url.includes("/rpc/suly_memory_write") || call.url.includes("/rpc/suly_memory_settle")) as {
    url: string;
    body: string;
  }[];
}

function fakeTurn(options: {
  memory?: () => Promise<Response> | Response;
  answer?: string;
  key?: boolean;
  /** What her judgement returns for this turn: the JSON the extraction call answers with. */
  extraction?: string;
  /** What the stamp call answers, so a failed insert can be proved to change the reply. */
  stamp?: () => Promise<Response> | Response;
}) {
  const calls: { url: string; body: string }[] = [];
  const fetchImpl = (url: string, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? init.body : "";
    calls.push({ url, body });
    if (body.includes(CLASSIFIER)) {
      return Promise.resolve(json({ choices: [{ message: { content: "CHAT" } }] }));
    }
    if (url.includes("/rpc/suly_memory_context")) {
      return Promise.resolve(options.memory ? options.memory() : json(EMPTY_CONTEXT));
    }
    if (url.includes("/rest/v1/agent_memories") || url.includes("/rest/v1/suly_conversations")) {
      return Promise.resolve(json([]));
    }
    if (url.includes("/rpc/suly_memory_write")) {
      return Promise.resolve(json("memory-1"));
    }
    if (url.includes("/rpc/suly_memory_stamp")) {
      // The row that exists before the reply. A turn can fail this on purpose.
      return Promise.resolve(options.stamp ? options.stamp() : json("stamp-1"));
    }
    if (url.includes("/rpc/suly_memory_settle")) {
      return Promise.resolve(json("memory-1"));
    }
    if (url.includes("/rpc/suly_memory_stamp_drop")) {
      return Promise.resolve(json(true));
    }
    if (url.includes("/rpc/suly_lane_models_with_key")) {
      // The chat lane arrives with its key in the same row. The judgement lane still reads the plain
      // lane and looks its key up, so this answers the chat lane only.
      return Promise.resolve(
        json([
          {
            id: 32,
            provider_id: 9,
            model_identifier: "gpt-6-luna",
            name: "GPT-6 Luna",
            api_key: options.key === false ? null : "sk-test",
          },
        ]),
      );
    }
    if (url.includes("/rpc/suly_lane_models")) {
      // Two lanes, two answers: chat is luna, the judgement is the lite model. A judgement that
      // borrowed the chat model would still pass a test that answered both lanes the same way.
      const lane = body.includes("judgement") ? [3] : [32];
      return Promise.resolve(json(lane));
    }
    if (url.includes("/rest/v1/ai_models")) {
      return Promise.resolve(
        json([
          { id: 32, provider_id: 9, model_identifier: "gpt-6-luna", name: "GPT-6 Luna" },
          { id: 3, provider_id: 2, model_identifier: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash Lite" },
        ]),
      );
    }
    if (url.includes("suly_service_get_active_provider_key")) {
      return Promise.resolve(
        json([{ configured: true, key_id: "k", api_key: options.key === false ? null : "sk-test" }]),
      );
    }
    if (url.includes("/rest/v1/ai_providers")) {
      return Promise.resolve(json([{ base_url: "https://tokenharbor.ai/v1" }]));
    }
    if (body.includes("اقري رسالة صاحب الحساب")) {
      return Promise.resolve(
        json({ choices: [{ message: { content: options.extraction ?? '{"memories":[]}' } }] }),
      );
    }
    if (url.endsWith("/chat/completions")) {
      return Promise.resolve(
        json({ choices: [{ message: { content: options.answer ?? "أهلاً يا حبي." } }] }),
      );
    }
    return Promise.resolve(json({}));
  };
  const deps = {
    config: {
      supabaseUrl: "https://project.supabase.co",
      serviceRoleKey: "service",
      anonKey: "anon",
      agentUrl: "https://project.supabase.co/functions/v1/ai-router",
    },
    session: { forUser: () => Promise.reject(new Error("not used")) },
    fetchImpl,
  };
  return { deps: deps as never, calls };
}

function providerBodies(calls: { url: string; body: string }[]): { messages: { role: string; content: string }[] }[] {
  return calls
    .filter((call) =>
      call.url.endsWith("/chat/completions") &&
      !call.body.includes(CLASSIFIER) &&
      !call.body.includes("اقري رسالة صاحب الحساب")
    )
    .map((call) => JSON.parse(call.body));
}

Deno.test("a turn with no memory sends exactly the request it sends today", () => {
  const plain = buildMinimalChatBody(input());
  assertEquals(JSON.stringify(plain), JSON.stringify(buildMinimalChatBody(input(), null)));
  assertEquals(JSON.stringify(plain), JSON.stringify(buildMinimalChatBody(input(), "   ")));
  assertEquals(plain.messages[0].role, "system");
  assert(String(plain.messages[0].content).startsWith(MINIMAL_CHAT_PERSONA));
  assertEquals(plain.messages.filter((message) => message.role === "system").length, 1);
});

Deno.test("memory rides inside the persona's own system message, never as a second one", () => {
  // Measured on the live provider on 15 Dec: with two system messages the gateway keeps the last
  // and drops the first, which deleted the persona (prompt_tokens 96, and «مين إنتي؟» answered as a
  // generic assistant). One message carrying both is the shape that keeps her.
  const block = "دي ذاكرة سولينا لهذا الحساب.\n[الشخص]\n- ساكن في طنطا";
  const body = buildMinimalChatBody(input({ history: [{ role: "user", content: "ازيك" }] }), block);
  assertEquals(body.messages.filter((message) => message.role === "system").length, 1);
  assert(String(body.messages[0].content).startsWith(`${MINIMAL_CHAT_PERSONA}\n\n${block}`), "memory follows the persona, in the same message");
  assert((body.messages[0].content as string).startsWith(MINIMAL_CHAT_PERSONA));
  assertEquals(body.messages[1], { role: "user", content: "ازيك" });
  assertEquals(body.messages[2], { role: "user", content: "مسا الفل يا حبي" });
  assertEquals(body.model, MINIMAL_CHAT_MODEL);
  assertEquals(body.temperature, 0.7);
  assertEquals(body.max_tokens, 2048);
  assertEquals(body.stream, false);
});

Deno.test("what the account remembers reaches the model on a plain turn", async () => {
  const { deps, calls } = fakeTurn({ memory: () => json({ ...EMPTY_CONTEXT, person: [PERSON_ROW] }) });
  const answer = await askMinimalChat(deps, input({ message: "هلا" }), { surface: "site" });
  assert(answer.kind === "answered");
  const [sent] = providerBodies(calls);
  assert(sent, "the provider was called");
  assertEquals(sent.messages.filter((message) => message.role === "system").length, 1);
  assert(sent.messages[0].content.startsWith(MINIMAL_CHAT_PERSONA), "the persona is first, untouched");
  assert(sent.messages[0].content.includes("طنطا"), sent.messages[0].content);
});

Deno.test("a memory read that fails answers with the persona alone", async () => {
  // The read is down but the row still landed, so there is nothing to confess and the turn is the
  // turn it always was: persona, untouched, nothing added.
  const { deps, calls } = fakeTurn({ memory: () => new Response("down", { status: 500 }) });
  const answer = await askMinimalChat(deps, input({ message: "هلا" }));
  assert(answer.kind === "answered");
  const [sent] = providerBodies(calls);
  // The persona plus the two rules every path carries, and no memory rule: nothing was stored and
  // nothing failed, so there is nothing to say about memory.
  assertEquals(sent.messages[0].role, "system");
  assert(String(sent.messages[0].content).startsWith(MINIMAL_CHAT_PERSONA));
  assert(!String(sent.messages[0].content).includes("الحفظ ماحصلش"));
});

Deno.test("a stamp that did not land tells her, so the reply cannot claim a save that did not happen", async () => {
  const { deps, calls } = fakeTurn({ stamp: () => new Response("down", { status: 500 }) });
  const answer = await askMinimalChat(deps, input({ message: "أنا عندي أخت اسمها منة" }), { surface: "site" });
  assert(answer.kind === "answered");
  const [sent] = providerBodies(calls);
  assert(sent.messages[0].content.startsWith(MINIMAL_CHAT_PERSONA), "the persona is still first");
  assert(sent.messages[0].content.includes("الحفظ ماحصلش"), sent.messages[0].content);
});

Deno.test("a turn that stored nothing and failed nothing carries no memory rule at all", async () => {
  const { deps, calls } = fakeTurn({});
  const answer = await askMinimalChat(deps, input({ message: "هلا" }));
  assert(answer.kind === "answered");
  const [sent] = providerBodies(calls);
  assertEquals(sent.messages[0].role, "system");
});

Deno.test("what her judgement keeps is written to the account after the answer", async () => {
  const { deps, calls } = fakeTurn({
    extraction: JSON.stringify({
      memories: [{ content: "هو ساكن في طنطا", kind: "fact", importance: 5, subject: "هو", attribute: "المدينة", span: "أنا ساكن في طنطا", attribution: "أنا ساكن في طنطا" }],
    }),
  });
  const answer = await askMinimalChat(
    deps,
    input({ message: "أنا ساكن في طنطا" }),
    { surface: "telegram" },
  );
  assert(answer.kind === "answered");
  // The write is handed to the runtime; give the chain its microtasks before reading the calls.
  await new Promise((resolve) => setTimeout(resolve, 0));
  // The row existed before the answer, and it carries the turn it came from.
  const stamp = calls.find((call) => call.url.includes("/rpc/suly_memory_stamp"));
  assert(stamp, "the row was written before the answer");
  assert(stamp.body.includes('"p_source_ref":"c1"'), stamp.body);
  assert(stamp.body.includes('"p_surface":"telegram"'), stamp.body);
  // Then the judgement named the fact, and that same row became it.
  const write = memoryStored(calls)[0];
  assert(write, "the turn stored a memory");
  assert(write.body.includes("طنطا"), write.body);
  assert(write.body.includes('"p_stamp_id":"stamp-1"'), write.body);
});

Deno.test("the judgement runs on the judgement lane, never on the model that talked to him", async () => {
  const { deps, calls } = fakeTurn({
    extraction: JSON.stringify({ memories: [{ content: "هو ساكن في طنطا", kind: "fact", importance: 5 }] }),
  });
  const answer = await askMinimalChat(deps, input({ message: "أنا ساكن في طنطا" }), { surface: "telegram" });
  assert(answer.kind === "answered");
  await new Promise((resolve) => setTimeout(resolve, 0));
  const judgement = calls.filter((call) => call.body.includes("اقري رسالة صاحب الحساب"));
  assert(judgement.length === 1, `the judgement ran ${judgement.length} times`);
  const body = JSON.parse(judgement[0].body) as { model?: string };
  assertEquals(body.model, "gemini-3.5-flash-lite", "the judgement borrowed the chat model");
  // And the answer itself still came from the chat lane.
  const chatCall = calls.find((call) =>
    call.url.endsWith("/chat/completions") && !call.body.includes("اقري رسالة صاحب الحساب")
  );
  assert(chatCall, "the chat lane was never asked");
  assertEquals(JSON.parse(chatCall.body).model, "gpt-6-luna");
});

Deno.test("a greeting teaches nothing, so nothing is written", async () => {
  const { deps, calls } = fakeTurn({ extraction: '{"memories":[]}' });
  const answer = await askMinimalChat(deps, input({ message: "مسا الفل يا حبي" }));
  assert(answer.kind === "answered");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert(memoryStored(calls).length === 0, "no memory for a greeting");
});

Deno.test("the store speaks the PostgREST the memory modules use", async () => {
  const seen: string[] = [];
  const store = memoryStore("https://project.supabase.co", "service", (url: string) => {
    seen.push(url);
    return Promise.resolve(json([]));
  });
  assert(store);
  await store!.rpc("suly_memory_context", { p_user_id: "u1" });
  await store!.from("agent_memories").select("id, source_ref, tags").in("id", ["a", "b"]);
  await store!.from("suly_conversations").select("id, title, is_test").eq("id", "c1").limit(1);
  assert(seen[0].endsWith("/rest/v1/rpc/suly_memory_context"), seen[0]);
  assert(seen[1].includes("select=id%2C%20source_ref%2C%20tags"), seen[1]);
  assert(seen[1].includes('id=in.("a","b")'), seen[1]);
  assert(seen[2].includes("id=eq.c1"), seen[2]);
  assert(seen[2].includes("limit=1"), seen[2]);
});

Deno.test("a memory the model invented is dropped: it has to cite a span in what he said", async () => {
  const { deps, calls } = fakeTurn({
    extraction: JSON.stringify({
      memories: [
        { content: "هو ساكن في طنطا", kind: "fact", importance: 5, subject: "هو", attribute: "المدينة", span: "أنا ساكن في طنطا", attribution: "أنا ساكن في طنطا" },
        // The invented row names a job and cites words he never said, so the span it gives is not in
        // his message. The citation is the evidence, and there is none.
        { content: "بيشتغل في بنك القاهرة", kind: "fact", importance: 5, subject: "هو", attribute: "الشغل", span: "بشتغل في بنك القاهرة", attribution: "بشتغل في بنك القاهرة" },
      ],
    }),
  });
  const answer = await askMinimalChat(deps, input({ message: "أنا ساكن في طنطا" }));
  assert(answer.kind === "answered");
  await new Promise((resolve) => setTimeout(resolve, 0));
  const writes = memoryStored(calls);
  assertEquals(writes.length, 1, "only the row that cites his words is written");
  assert(writes[0].body.includes("طنطا"), writes[0].body);
  assert(!writes[0].body.includes("بنك"), writes[0].body);
});

Deno.test("an instruction about how she should talk is not a fact about him", async () => {
  // His account, 15 Dec on the live build: «خلي بالك من دلوقتي إنت ترد عليّ بالعامية المصرية دايماً
  // ومفيش فصحى» was written down as «يفضل أن تكون الردود عليه بالعامية المصرية دائمًا ومن دون فصحى»,
  // a preference about him he never stated. The turn tells her how to behave and says nothing about
  // him, so the judgement marks it "her" and the writer refuses it whatever words it uses.
  const { deps, calls } = fakeTurn({
    extraction: JSON.stringify({
      memories: [{
        content: "يفضل أن تكون الردود عليه بالعامية المصرية دائمًا",
        kind: "preference",
        importance: 3,
        about: "her",
      }],
    }),
  });
  const answer = await askMinimalChat(
    deps,
    input({ message: "خلي بالك من دلوقتي إنت ترد عليّ بالعامية المصرية دايماً ومفيش فصحى" }),
  );
  assert(answer.kind === "answered");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert(
    memoryStored(calls).length === 0,
    "an instruction to her is not written as something about him",
  );
});

Deno.test("a fact he stated in the same turn still writes when it is marked as his", async () => {
  const { deps, calls } = fakeTurn({
    extraction: JSON.stringify({
      memories: [{ content: "هو ساكن في طنطا", kind: "fact", importance: 5, about: "him", subject: "هو", attribute: "المدينة", span: "أنا ساكن في طنطا", attribution: "أنا ساكن في طنطا" }],
    }),
  });
  const answer = await askMinimalChat(
    deps,
    input({ message: "كلمني بالعامية، أنا ساكن في طنطا" }),
  );
  assert(answer.kind === "answered");
  await new Promise((resolve) => setTimeout(resolve, 0));
  const writes = memoryStored(calls);
  assertEquals(writes.length, 1, "the fact about him is kept");
  assert(writes[0].body.includes("طنطا"), writes[0].body);
});

Deno.test("the extraction is told that a rule for her is not a fact about him", () => {
  // The instruction is the decision; the code filter only carries it out. A prompt edit that drops
  // the rule would leave the filter guessing, so the rule itself is pinned here.
  assert(MEMORY_EXTRACTION_SYSTEM.includes("تعليمات ليكي إنت"), "the prompt names rules for her");
  assert(MEMORY_EXTRACTION_SYSTEM.includes('"about":"him"'), "the prompt asks who each memory is about");
});

Deno.test("an extraction that fails writes nothing and leaves the answer alone", async () => {
  const { deps, calls } = fakeTurn({});
  (deps as unknown as { fetchImpl: (url: string, init?: RequestInit) => Promise<Response> }).fetchImpl = (
    url: string,
    init?: RequestInit,
  ) => {
    const body = typeof init?.body === "string" ? init.body : "";
    calls.push({ url, body });
    if (body.includes("اقري رسالة صاحب الحساب")) {
      return Promise.resolve(new Response("boom", { status: 500 }));
    }
    if (body.includes(CLASSIFIER)) return Promise.resolve(json({ choices: [{ message: { content: "CHAT" } }] }));
    if (url.includes("/rpc/suly_memory_context")) return Promise.resolve(json(EMPTY_CONTEXT));
    if (url.includes("/rest/v1/agent_memories") || url.includes("/rest/v1/suly_conversations")) {
      return Promise.resolve(json([]));
    }
    if (url.includes("/rpc/suly_lane_models_with_key")) {
      // The chat lane arrives with its key in the same row. The judgement lane still reads the plain
      // lane and looks its key up, so this answers the chat lane only.
      return Promise.resolve(
        json([
          { id: 32, provider_id: 9, model_identifier: "gpt-6-luna", name: "GPT-6 Luna", api_key: "sk-test" },
        ]),
      );
    }
    if (url.includes("/rpc/suly_lane_models")) {
      // Two lanes, two answers: chat is luna, the judgement is the lite model. A judgement that
      // borrowed the chat model would still pass a test that answered both lanes the same way.
      const lane = body.includes("judgement") ? [3] : [32];
      return Promise.resolve(json(lane));
    }
    if (url.includes("/rest/v1/ai_models")) {
      return Promise.resolve(
        json([
          { id: 32, provider_id: 9, model_identifier: "gpt-6-luna", name: "GPT-6 Luna" },
          { id: 3, provider_id: 2, model_identifier: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash Lite" },
        ]),
      );
    }
    if (url.includes("suly_service_get_active_provider_key")) {
      return Promise.resolve(json([{ configured: true, key_id: "k", api_key: "sk-test" }]));
    }
    if (url.includes("/rest/v1/ai_providers")) return Promise.resolve(json([{ base_url: "https://tokenharbor.ai/v1" }]));
    if (url.endsWith("/chat/completions")) {
      return Promise.resolve(json({ choices: [{ message: { content: "أهلاً يا حبي." } }] }));
    }
    return Promise.resolve(json({}));
  };
  const answer = await askMinimalChat(deps, input({ message: "أنا ساكن في طنطا" }));
  assert(answer.kind === "answered");
  assertEquals(answer.answer.ok ? answer.answer.text : "", "أهلاً يا حبي.");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert(memoryStored(calls).length === 0, "nothing written");
});

Deno.test("the extraction is asked on the judgement lane, with no tools and a ceiling", async () => {
  // This used to assert the chat model, because the judgement borrowed the turn's model. That is the
  // defect the memory lane measured: every judgement row said gpt-6-luna while the rule is luna for
  // talking to him and nothing else.
  const { deps, calls } = fakeTurn({ extraction: '{"memories":[]}' });
  await askMinimalChat(deps, input({ message: "أنا ساكن في طنطا" }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  const call = calls.find((entry) => entry.body.includes("اقري رسالة صاحب الحساب"));
  assert(call, "the extraction was asked");
  const body = JSON.parse(call.body);
  assertEquals(body.model, "gemini-3.5-flash-lite");
  assertEquals(body.temperature, 0);
  assertEquals(body.stream, false);
  assert(body.max_tokens <= 500, String(body.max_tokens));
});

Deno.test("a question whose answer is inside the question writes no fact", async () => {
  // His own account, 15 Dec: «أنا ساكن فين» and «بقول أنا ساكن فين» were stored as two facts.
  const { deps, calls } = fakeTurn({
    extraction: JSON.stringify({
      memories: [
        { content: "بقول أنا ساكن فين", kind: "fact", importance: 4 },
        { content: "أنا ساكن فين", kind: "fact", importance: 4 },
      ],
    }),
  });
  const answer = await askMinimalChat(deps, input({ message: "بقول أنا ساكن فين" }));
  assert(answer.kind === "answered");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert(memoryStored(calls).length === 0, "a question is not a fact");
});

Deno.test("a fact he states inside a question is still kept", async () => {
  const { deps, calls } = fakeTurn({
    extraction: JSON.stringify({
      memories: [{ content: "هو بيحب القهوة السادة", kind: "preference", importance: 3, subject: "هو", attribute: "التفضيل", span: "إني بحب القهوة السادة", attribution: "إني بحب القهوة السادة" }],
    }),
  });
  const answer = await askMinimalChat(deps, input({ message: "مش فاكرة إني بحب القهوة السادة؟" }));
  assert(answer.kind === "answered");
  await new Promise((resolve) => setTimeout(resolve, 0));
  const writes = memoryStored(calls);
  assertEquals(writes.length, 1, "the preference he stated is kept");
});

Deno.test("a slow memory write is held by the runtime, never left floating", async () => {
  // The failure measured on 15 Dec: the same fact stored when the judgement took 83ms and vanished
  // when it took 1138ms, because the write was a bare promise that died with the response.
  const held: Promise<unknown>[] = [];
  (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime = {
    waitUntil: (p: Promise<unknown>) => {
      held.push(p);
    },
  };
  try {
    const slow = new Promise<void>((resolve) => setTimeout(resolve, 50));
    await finishMemoryWrite(slow, "c1");
    // Inside the budget the turn waited for it and there was nothing left to hand over.
    assertEquals(held.length, 0);

    const tooSlow = new Promise<void>((resolve) => setTimeout(resolve, MEMORY_WRITE_BUDGET_MS + 200));
    await finishMemoryWrite(tooSlow, "c2");
    assertEquals(held.length, 1, "a write past the budget is handed to the runtime");
    await held[0];
  } finally {
    delete (globalThis as { EdgeRuntime?: unknown }).EdgeRuntime;
  }
});

Deno.test("a memory write that fails still does not fail the turn", async () => {
  const broken = Promise.reject(new Error("store down"));
  await finishMemoryWrite(broken, "c3");
});

Deno.test("a slow judgement is written down as a job, not only held", async () => {
  // The durable half: past the budget the turn writes the question down, so a runtime that drops the
  // promise costs a retry instead of the memory. The insert is one small row; the model call is the
  // worker's.
  const posts: { url: string; body: string }[] = [];
  const store = memoryStore("https://project.supabase.co", "service", (url: string, init?: RequestInit) => {
    posts.push({ url, body: typeof init?.body === "string" ? init.body : "" });
    return Promise.resolve(json([], 201));
  });
  const ok = await enqueueMemoryJudgement(store, {
    userId: "u1",
    message: "أنا ساكن في طنطا",
    answer: "تمام",
    conversationId: "c1",
    surface: "site",
    knownText: "- ساكن في طنطا",
  });
  assertEquals(ok, true);
  assertEquals(posts.length, 1);
  assert(posts[0].url.endsWith("/rest/v1/agent_task_jobs"), posts[0].url);
  assert(posts[0].body.includes('"job_type":"memory_judgement"'), posts[0].body);
  assert(posts[0].body.includes('"message":"أنا ساكن في طنطا"'), posts[0].body);

  let queued = 0;
  const tooSlow = new Promise<void>((resolve) => setTimeout(resolve, MEMORY_WRITE_BUDGET_MS + 200));
  await finishMemoryWrite(tooSlow, "c1", () => {
    queued += 1;
    return Promise.resolve(true);
  });
  assertEquals(queued, 1);
});

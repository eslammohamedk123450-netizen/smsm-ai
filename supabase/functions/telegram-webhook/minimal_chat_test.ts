import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  askMinimalChat,
  buildMinimalChatBody,
  isPlainChat,
  MINIMAL_CHAT_MODEL,
  MINIMAL_CHAT_PERSONA,
  MINIMAL_CHAT_TIMEOUT_MS,
} from "./minimal_chat.ts";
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

Deno.test("a greeting is plain chat", () => {
  assert(isPlainChat(input()));
});

Deno.test("a question about him is plain chat", () => {
  assert(isPlainChat(input({ message: "فاكره اسمي؟" })));
});

Deno.test("a request for work goes to the router", () => {
  for (const message of [
    "ابعت ايميل لأحمد",
    "احجز لي طاولة",
    "ابحث عن سعر التذكرة",
    "send this to Sara",
  ]) {
    assert(!isPlainChat(input({ message })), message);
  }
});

Deno.test("an approval, a voice turn and an agent run never take this path", () => {
  assert(!isPlainChat(input({ approval: { requestId: "r1", originalText: "x" } })));
  assert(!isPlainChat(input({ voiceTurn: true })));
  assert(!isPlainChat(input({ executionMode: "agent" })));
});

Deno.test("a command, a link or a long message never take this path", () => {
  assert(!isPlainChat(input({ message: "/start" })));
  assert(!isPlainChat(input({ message: "شوف https://example.com" })));
  assert(!isPlainChat(input({ message: "ا".repeat(401) })));
});

Deno.test("the body is the persona, the conversation, and the measured parameters", () => {
  const body = buildMinimalChatBody(input({
    history: [
      { role: "user", content: "ازيك" },
      { role: "assistant", content: "أهلاً، أنا كويسة، وأنت ازيك؟" },
    ],
  }));
  assertEquals(body.model, MINIMAL_CHAT_MODEL);
  assertEquals(body.temperature, 0.7);
  assertEquals(body.max_tokens, 2048);
  assertEquals(body.stream, false);
  assertEquals(body.messages[0], { role: "system", content: MINIMAL_CHAT_PERSONA });
  assertEquals(body.messages.length, 4);
  assertEquals(body.messages[3], { role: "user", content: "مسا الفل يا حبي" });
  assertEquals(body.messages.filter((message) => message.role === "system").length, 1);
});

Deno.test("the persona tells her he is a man, so she does not hedge between the two", () => {
  // Measured on the live model: without this line she writes «إنتي/إنت» and «حبيبي/حبيبتي» to a man.
  assert(MINIMAL_CHAT_PERSONA.includes("اللي بتكلميه راجل"));
  assert(MINIMAL_CHAT_PERSONA.includes("خاطبيه بالمذكر"));
});

Deno.test("history is capped so the prompt cannot grow into the router's problem", () => {
  const history = Array.from({ length: 40 }, (_, index) => ({
    role: (index % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
    content: `message ${index}`,
  }));
  const body = buildMinimalChatBody(input({ history }));
  assertEquals(body.messages.length, 14);
});

function deps(responses: Response[]) {
  let index = 0;
  return {
    config: {
      supabaseUrl: "https://project.supabase.co",
      serviceRoleKey: "service",
      anonKey: "anon",
      agentUrl: "https://project.supabase.co/functions/v1/ai-router",
    },
    session: { forUser: () => Promise.reject(new Error("not used")) },
    fetchImpl: (_url: string, _init?: RequestInit) => {
      const response = responses[index++] ?? new Response("{}", { status: 500 });
      return Promise.resolve(response);
    },
  } as never;
}

Deno.test("the measured reply comes back as the answer, marked minimal", async () => {
  const answer = await askMinimalChat(
    deps([
      new Response(JSON.stringify([{ configured: true, key_id: "k", api_key: "sk-test" }]), { status: 200 }),
      new Response(JSON.stringify([{ base_url: "https://tokenharbor.ai/v1" }]), { status: 200 }),
      new Response(
        JSON.stringify({ choices: [{ message: { content: "مسا النور يا حبي، نورت." } }] }),
        { status: 200 },
      ),
    ]),
    input(),
  );
  assertEquals(answer, {
    kind: "answered",
    answer: {
      ok: true,
      text: "مسا النور يا حبي، نورت.",
      model: MINIMAL_CHAT_MODEL,
      minimal: true,
    },
  });
});

Deno.test("no key means the router runs instead", async () => {
  const answer = await askMinimalChat(
    deps([new Response(JSON.stringify([{ configured: true, key_id: null, api_key: null }]), { status: 200 })]),
    input(),
  );
  assertEquals(answer, { kind: "not_applicable" });
});

Deno.test("a provider refusal is a failure the turn owns, not a handover", async () => {
  const answer = await askMinimalChat(
    deps([
      new Response(JSON.stringify([{ configured: true, key_id: "k", api_key: "sk-test" }]), { status: 200 }),
      new Response(JSON.stringify([{ base_url: "https://tokenharbor.ai/v1" }]), { status: 200 }),
      new Response("{\"error\":\"boom\"}", { status: 500 }),
      new Response("{}", { status: 200 }),
    ]),
    input(),
  );
  assertEquals(answer, { kind: "failed", reason: "provider_http_500" });
});

Deno.test("the turn is recorded before the answer is handed back", async () => {
  const calls: string[] = [];
  const d = deps([]);
  let index = 0;
  const scripted = [
    new Response(JSON.stringify([{ configured: true, key_id: "k", api_key: "sk-test" }]), { status: 200 }),
    new Response(JSON.stringify([{ base_url: "https://tokenharbor.ai/v1" }]), { status: 200 }),
    new Response(JSON.stringify({ choices: [{ message: { content: "مسا النور يا حبي، نورت." } }] }), { status: 200 }),
    new Response("{}", { status: 200 }),
    new Response("{}", { status: 201 }),
    new Response("{}", { status: 200 }),
    new Response("{}", { status: 201 }),
  ];
  (d as { fetchImpl: (url: string) => Promise<Response> }).fetchImpl = (url: string) => {
    calls.push(url);
    return Promise.resolve(scripted[index++] ?? new Response("{}", { status: 200 }));
  };
  const answer = await askMinimalChat(d, input());
  assert(answer.kind === "answered");
  const joined = calls.join("\n");
  assert(joined.includes("suly_claim_ai_request"), "claim");
  assert(joined.includes("/rest/v1/suly_messages"), "her message row");
  assert(joined.includes("suly_finish_ai_request"), "finish");
  assert(joined.includes("suly_ai_request_events"), "the event every lane reads");
  assert(joined.includes("record_ai_model_attempt"), "the attempt");
});

Deno.test("a failed direct call records why, and hands over to the router", async () => {
  const calls: string[] = [];
  const d = deps([]);
  let index = 0;
  const scripted = [
    new Response(JSON.stringify([{ configured: true, key_id: "k", api_key: "sk-test" }]), { status: 200 }),
    new Response(JSON.stringify([{ base_url: "https://tokenharbor.ai/v1" }]), { status: 200 }),
    new Response(JSON.stringify({ error: { message: "rate limit" } }), { status: 429 }),
    new Response("{}", { status: 200 }),
  ];
  (d as { fetchImpl: (url: string, init?: RequestInit) => Promise<Response> }).fetchImpl = (
    url: string,
    init?: RequestInit,
  ) => {
    calls.push(`${url} ${init?.body ?? ""}`);
    return Promise.resolve(scripted[index++] ?? new Response("{}", { status: 200 }));
  };
  const answer = await askMinimalChat(d, input());
  assertEquals(answer.kind, "failed");
  const attempt = calls.find((call) => call.includes("record_ai_model_attempt")) ?? "";
  assert(attempt.includes("provider_http_429"), attempt);
  assert(!calls.some((call) => call.includes("suly_claim_ai_request")), "no request row for a turn that did not answer");
});

Deno.test("a call that never answered gets one more attempt, and the second one lands", async () => {
  const calls: string[] = [];
  const d = deps([]);
  let index = 0;
  const scripted: Array<Promise<unknown> | Response> = [
    new Response(JSON.stringify([{ configured: true, key_id: "k", api_key: "sk-test" }]), { status: 200 }),
    new Response(JSON.stringify([{ base_url: "https://tokenharbor.ai/v1" }]), { status: 200 }),
    Promise.reject(new DOMException("The signal has been aborted", "AbortError")),
    new Response("{}", { status: 200 }),
    new Response(JSON.stringify({ choices: [{ message: { content: "أنا كويسة، وإنت؟" } }] }), { status: 200 }),
    new Response("{}", { status: 200 }),
    new Response("{}", { status: 201 }),
    new Response("{}", { status: 200 }),
    new Response("{}", { status: 201 }),
  ];
  (d as { fetchImpl: (url: string) => Promise<unknown> }).fetchImpl = (url: string) => {
    calls.push(url);
    return Promise.resolve(scripted[index++]);
  };
  const answer = await askMinimalChat(d, input());
  assertEquals(answer.kind, "answered");
  const attempts = calls.filter((call) => call.includes("record_ai_model_attempt"));
  assertEquals(attempts.length, 2, "one row for the aborted attempt and one for the answer");
});

Deno.test("the direct call is cut off well before the router's budget", () => {
  // Live calls on 15 Dec answered in 3.6-6.5 s, so the cap sits above that and far below the
  // 24 s the router path took on a two-word message.
  assert(MINIMAL_CHAT_TIMEOUT_MS >= 6000);
  assert(MINIMAL_CHAT_TIMEOUT_MS <= 12000);
});

Deno.test("a turn that is not plain chat never calls the provider", async () => {
  let calls = 0;
  const d = deps([]);
  (d as { fetchImpl: () => Promise<Response> }).fetchImpl = () => {
    calls += 1;
    return Promise.resolve(new Response("{}", { status: 500 }));
  };
  const answer = await askMinimalChat(d, input({ message: "ابعت ايميل لأحمد" }));
  assertEquals(answer, { kind: "not_applicable" });
  assertEquals(calls, 0);
});

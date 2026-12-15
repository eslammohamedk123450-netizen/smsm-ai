import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  askMinimalChat,
  buildMinimalChatBody,
  isDirectPathEligible,
  turnNeedsTools,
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

Deno.test("a greeting and a question are turns the direct path may take", () => {
  assert(isDirectPathEligible(input()));
  assert(isDirectPathEligible(input({ message: "فاكره اسمي؟" })));
});

Deno.test("his own sentences are not read for words any more", () => {
  // Each of these used to be sent to the router by a substring: «أتكلم» contains «كلم»,
  // «هاتلي» contains «هات», «غير كده» contains «غير». The model decides now.
  for (const message of [
    "عايز أتكلم معاك شوية",
    "كلمني عن نفسك",
    "هاتلي حاجة حلوة",
    "غير كده خالص",
    "سجل عندك إني تعبان",
    "ابحث في قلبي",
  ]) {
    assert(isDirectPathEligible(input({ message })), message);
  }
});

Deno.test("a long message is a message, not a work request", () => {
  assert(isDirectPathEligible(input({ message: "ا".repeat(900) })));
});

Deno.test("the model decides whether a turn needs a tool", async () => {
  const ask = (answer: string, status = 200) => {
    const fetchImpl = () => Promise.resolve(
      new Response(JSON.stringify({ choices: [{ message: { content: answer } }] }), { status }),
    );
    return turnNeedsTools(fetchImpl as never, "https://x/v1/chat/completions", "k", "ابعت ايميل");
  };
  assert(await ask("TOOL"));
  assert(!(await ask("CHAT")));
  assert(await ask("", 500));
  assert(await ask("???"));
});

Deno.test("an approval, a voice turn and an agent run never take this path", () => {
  assert(!isDirectPathEligible(input({ approval: { requestId: "r1", originalText: "x" } })));
  assert(!isDirectPathEligible(input({ voiceTurn: true })));
  assert(!isDirectPathEligible(input({ executionMode: "agent" })));
});

Deno.test("a command never takes this path", () => {
  assert(!isDirectPathEligible(input({ message: "/start" })));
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

/** Answers the routing question with CHAT, and the memory read with an empty account, without
    consuming the scripted responses - so each test still describes the provider call it is about.
    A test that is about memory answers those two itself. */
function withClassifier(
  inner: (url: string, init?: RequestInit) => Promise<Response>,
): (url: string, init?: RequestInit) => Promise<Response> {
  return (url: string, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? init.body : "";
    if (body.includes("صنّف رسالة واحدة")) {
      return Promise.resolve(
        new Response(JSON.stringify({ choices: [{ message: { content: "CHAT" } }] }), { status: 200 }),
      );
    }
    if (url.includes("/rpc/suly_memory_context")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({ person: [], conversation: [], work: { state: [], entries: [] }, company: [], self: [] }),
          { status: 200 },
        ),
      );
    }
    if (url.includes("/rest/v1/agent_memories") || url.includes("/rest/v1/suly_conversations")) {
      return Promise.resolve(new Response("[]", { status: 200 }));
    }
    if (url.includes("/rpc/suly_memory_write")) {
      return Promise.resolve(new Response(JSON.stringify("memory-1"), { status: 200 }));
    }
    return inner(url, init);
  };
}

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
    fetchImpl: withClassifier((_url: string, _init?: RequestInit) => {
      const response = responses[index++] ?? new Response("{}", { status: 500 });
      return Promise.resolve(response);
    }),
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
  (d as { fetchImpl: (url: string, init?: RequestInit) => Promise<Response> }).fetchImpl = withClassifier((url: string) => {
    calls.push(url);
    return Promise.resolve(scripted[index++] ?? new Response("{}", { status: 200 }));
  });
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
  (d as { fetchImpl: (url: string, init?: RequestInit) => Promise<Response> }).fetchImpl = withClassifier((
    url: string,
    init?: RequestInit,
  ) => {
    calls.push(`${url} ${init?.body ?? ""}`);
    return Promise.resolve(scripted[index++] ?? new Response("{}", { status: 200 }));
  });
  const answer = await askMinimalChat(d, input());
  assertEquals(answer.kind, "failed");
  const attempt = calls.find((call) => call.includes("record_ai_model_attempt")) ?? "";
  assert(attempt.includes("provider_http_429"), attempt);
  assert(!calls.some((call) => call.includes("suly_claim_ai_request")), "no request row for a turn that did not answer");
});

Deno.test("a call that never answered ends the turn, because there is no cap to retry around", async () => {
  const calls: string[] = [];
  const d = deps([]);
  let index = 0;
  const scripted: Array<Promise<Response> | Response> = [
    new Response(JSON.stringify([{ configured: true, key_id: "k", api_key: "sk-test" }]), { status: 200 }),
    new Response(JSON.stringify([{ base_url: "https://tokenharbor.ai/v1" }]), { status: 200 }),
    Promise.reject(new DOMException("The signal has been aborted", "AbortError")),
    new Response("{}", { status: 200 }),
  ];
  (d as { fetchImpl: (url: string, init?: RequestInit) => Promise<Response> }).fetchImpl = withClassifier((url: string) => {
    calls.push(url);
    return Promise.resolve(scripted[index++] as Response);
  });
  const answer = await askMinimalChat(d, input());
  assertEquals(answer, { kind: "failed", reason: "model_timeout" });
  assertEquals(calls.filter((call) => call.includes("record_ai_model_attempt")).length, 1);
});

Deno.test("the only bound on the direct call is a safety net, not a budget", () => {
  // Live calls on 15 Dec answered in 3.6-6.5 s, so the cap sits above that and far below the
  // 24 s the router path took on a two-word message.
  assert(MINIMAL_CHAT_TIMEOUT_MS >= 45_000);
});

Deno.test("a command never reaches the provider", async () => {
  let calls = 0;
  const d = deps([]);
  (d as { fetchImpl: (url: string, init?: RequestInit) => Promise<Response> }).fetchImpl = withClassifier((url) => {
    // A row in the direct path's own decline log is not a provider call: the guard is that a
    // command never reaches a model, and the log table is how a decline stops being invisible.
    if (!url.includes("/rest/v1/suly_message_model_log")) calls += 1;
    return Promise.resolve(new Response("{}", { status: 500 }));
  });
  const answer = await askMinimalChat(d, input({ message: "/start" }));
  assertEquals(answer, { kind: "not_applicable" });
  assertEquals(calls, 0);
});

Deno.test("a turn the model calls a tool request goes to the router without answering", async () => {
  const d = deps([]);
  (d as { fetchImpl: (url: string, init?: RequestInit) => Promise<Response> }).fetchImpl = (
    url: string,
    init?: RequestInit,
  ) => {
    const body = typeof init?.body === "string" ? init.body : "";
    if (url.includes("suly_service_get_active_provider_key")) {
      return Promise.resolve(new Response(JSON.stringify([{ configured: true, api_key: "sk" }]), { status: 200 }));
    }
    if (url.includes("ai_providers")) {
      return Promise.resolve(new Response(JSON.stringify([{ base_url: "https://x/v1" }]), { status: 200 }));
    }
    if (body.includes("صنّف رسالة واحدة")) {
      return Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: "TOOL" } }] }), { status: 200 }));
    }
    return Promise.resolve(new Response("{}", { status: 200 }));
  };
  const answer = await askMinimalChat(d, input({ message: "ابعت ايميل لأحمد" }));
  assertEquals(answer, { kind: "not_applicable" });
});

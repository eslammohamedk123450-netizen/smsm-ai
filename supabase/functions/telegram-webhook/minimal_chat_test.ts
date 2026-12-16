import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  askMinimalChat,
  buildMinimalChatBody,
  isDirectPathEligible,
  historyDigestFor,
  turnNeedsTools,
  MINIMAL_CHAT_MODEL,
  MINIMAL_CHAT_PERSONA,
  MINIMAL_CHAT_FAILURE_SENTENCE,
  MINIMAL_CHAT_TIMEOUT_MS,
  TURN_CLASSIFIER_SYSTEM,
} from "./minimal_chat.ts";
import type { AgentInput } from "./agent.ts";
import { workBlockInstruction } from "../_shared/chat_work.ts";
import { INTERNALS_RULE, STATE_CLAIM_RULE } from "../_shared/state_claim_rule.ts";
import type { MinimalChatWorkDoor } from "./minimal_chat.ts";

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
  // Six turns verbatim, one system message, his own message: eight. It was fourteen before the
  // window came down from twelve, and every one of those turns was paid for on every message.
  assertEquals(body.messages.length, 8);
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
    if (url.includes("/rpc/suly_lane_models")) {
      // The chat lane is a table read now, and it is answered here rather than from the script so a
      // test that counts provider calls still counts only provider calls.
      return Promise.resolve(new Response(JSON.stringify([32]), { status: 200 }));
    }
    if (url.includes("/rest/v1/ai_models")) {
      return Promise.resolve(
        new Response(
          JSON.stringify([{ id: 32, provider_id: 9, model_identifier: "gpt-6-luna", name: "GPT-6 Luna" }]),
          { status: 200 },
        ),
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
    // The row written before the reply, answered here so it never eats a scripted provider response.
    if (url.includes("/rpc/suly_memory_stamp")) {
      return Promise.resolve(new Response(JSON.stringify("stamp-1"), { status: 200 }));
    }
    if (url.includes("/rpc/suly_memory_settle")) {
      return Promise.resolve(new Response(JSON.stringify("memory-1"), { status: 200 }));
    }
    if (url.includes("/rpc/suly_memory_stamp_drop")) {
      return Promise.resolve(new Response(JSON.stringify(true), { status: 200 }));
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
    if (url.includes("rpc/suly_lane_models")) {
      return Promise.resolve(new Response(JSON.stringify([32]), { status: 200 }));
    }
    if (url.includes("ai_models")) {
      return Promise.resolve(
        new Response(
          JSON.stringify([{ id: 32, provider_id: 9, model_identifier: "gpt-6-luna", name: "GPT-6 Luna" }]),
          { status: 200 },
        ),
      );
    }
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

// ---------------------------------------------------------------------------
// The work door: a turn the classifier keeps on this path can still need work, and the model is the
// one that says so. «فيه إيه جديد في الميل؟» is a question, so it stays here; the answer to it is a
// read, so the reply ends with a work block and the channel opens the job.
//
// The first test is the one that protects her voice and the lanes' merge: one system message, and
// one order inside it - persona, memory, work block - because this gateway keeps only the last
// system message it is given, and because memory and the block both append here.
// ---------------------------------------------------------------------------

const WORK_REPLY = [
  "هبصلك على الميل دلوقتي وأقولك اللي فيه.",
  "",
  "```work",
  '{"objective": "افتح الميل وهات آخر رسالة: مين اللي باعتها والموضوع", "expected_seconds": 60}',
  "```",
].join("\n");

const MAILBOX_QUESTION = "فيه إيه جديد في الميل؟";
const MEMORY = "ذكريات الحساب: بيحب القهوة السادة، وبيشتغل من طنطا.";

function answering(text: string) {
  return [
    new Response(JSON.stringify([{ configured: true, key_id: "k", api_key: "sk-test" }]), { status: 200 }),
    new Response(JSON.stringify([{ base_url: "https://tokenharbor.ai/v1" }]), { status: 200 }),
    new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), { status: 200 }),
  ];
}

function scriptedDeps(responses: Response[], calls: string[] = []) {
  let index = 0;
  return {
    config: {
      supabaseUrl: "https://project.supabase.co",
      serviceRoleKey: "service",
      anonKey: "anon",
      agentUrl: "https://project.supabase.co/functions/v1/ai-router",
    },
    session: { forUser: () => Promise.reject(new Error("not used")) },
    fetchImpl: withClassifier((url: string, init?: RequestInit) => {
      calls.push(`${url} ${init?.body ?? ""}`.trim());
      return Promise.resolve(responses[index++] ?? new Response("{}", { status: 200 }));
    }),
  } as never;
}

function doorRecorder() {
  const orders: Array<{ objective: string; expectedSeconds: number | null }> = [];
  const door: MinimalChatWorkDoor = {
    handOff: (turn) => {
      orders.push(turn.order);
      return Promise.resolve({ enqueued: true, jobId: "job-1" });
    },
  };
  return { door, orders };
}

Deno.test("one system message, and the order inside it is persona, memory, work block", () => {
  const withAll = buildMinimalChatBody(input(), MEMORY, workBlockInstruction());
  assertEquals(withAll.messages.filter((message) => message.role === "system").length, 1);
  const system = withAll.messages[0].content as string;
  assert(system.startsWith(MINIMAL_CHAT_PERSONA), "the persona must stay first, character for character");
  const personaAt = system.indexOf(MINIMAL_CHAT_PERSONA);
  const memoryAt = system.indexOf(MEMORY);
  const workAt = system.indexOf(workBlockInstruction());
  assert(memoryAt > personaAt, "memory must come after the persona");
  assert(workAt > memoryAt, "the work block must come after memory, last before his message");
  assertEquals(withAll.messages[withAll.messages.length - 1], { role: "user", content: "مسا الفل يا حبي" });

  const noMemory = buildMinimalChatBody(input(), null, workBlockInstruction());
  assertEquals(noMemory.messages.filter((message) => message.role === "system").length, 1);
  assert((noMemory.messages[0].content as string).includes(workBlockInstruction()));
  assertEquals(buildMinimalChatBody(input()).messages[0].content, MINIMAL_CHAT_PERSONA);
});

Deno.test("a reply that hands off work: he reads her words, and the order is opened once, after they are stored", async () => {
  const calls: string[] = [];
  const { door, orders } = doorRecorder();
  const answer = await askMinimalChat(scriptedDeps(answering(WORK_REPLY), calls), input({ message: MAILBOX_QUESTION }), { workDoor: door });

  assert(answer.kind === "answered");
  // The answer is a union of the success and failure shapes; read it only after saying which.
  assert(answer.answer.ok, "the direct path refused instead of answering");
  if (!answer.answer.ok) return;
  assertEquals(answer.answer.text, "هبصلك على الميل دلوقتي وأقولك اللي فيه.");
  assert(!answer.answer.text.includes("```"), "the block reached the reply he reads");

  assertEquals(orders.length, 1, "the order was not opened exactly once");
  assertEquals(orders[0].objective, "افتح الميل وهات آخر رسالة: مين اللي باعتها والموضوع");
  assertEquals(orders[0].expectedSeconds, 60);

  const storedAt = calls.findIndex((call) => call.includes("/rest/v1/suly_messages"));
  assert(storedAt >= 0, "her message was not stored");
  assert(!calls[storedAt].includes("```work"), "the stored message carries the block");
  assert(calls[storedAt].includes("هبصلك على الميل"), "the stored message is not her words");
});

Deno.test("no block, no work: a reply that answers leaves the door shut", async () => {
  const { door, orders } = doorRecorder();
  const answer = await askMinimalChat(scriptedDeps(answering("مسا النور يا حبي، نورت.")), input({ message: MAILBOX_QUESTION }), { workDoor: door });
  assert(answer.kind === "answered");
  assertEquals(orders.length, 0);
});

Deno.test("no door, no instruction, and no work even if the model writes a block", async () => {
  const answer = await askMinimalChat(scriptedDeps(answering(WORK_REPLY)), input({ message: MAILBOX_QUESTION }));
  assert(answer.kind === "answered");
  // The answer is a union of the success and failure shapes; read it only after saying which.
  assert(answer.answer.ok, "the direct path refused instead of answering");
  if (!answer.answer.ok) return;
  assert(!answer.answer.text.includes("```"));
});

Deno.test("a queue that is down costs him nothing he already read", async () => {
  const door: MinimalChatWorkDoor = {
    handOff: () => Promise.reject(new Error("queue unavailable")),
  };
  const answer = await askMinimalChat(scriptedDeps(answering(WORK_REPLY)), input({ message: MAILBOX_QUESTION }), { workDoor: door });
  assert(answer.kind === "answered");
  // The answer is a union of the success and failure shapes; read it only after saying which.
  assert(answer.answer.ok, "the direct path refused instead of answering");
  if (!answer.answer.ok) return;
  assertEquals(answer.answer.text, "هبصلك على الميل دلوقتي وأقولك اللي فيه.");
});

Deno.test("a reply that is only a block is not delivered and opens nothing", async () => {
  const calls: string[] = [];
  const { door, orders } = doorRecorder();
  const onlyBlock = "```work\n{\"objective\": \"افتح الميل\", \"expected_seconds\": 30}\n```";
  const answer = await askMinimalChat(scriptedDeps(answering(onlyBlock), calls), input({ message: MAILBOX_QUESTION }), { workDoor: door });
  assertEquals(answer, { kind: "failed", reason: "empty_response" });
  assertEquals(orders.length, 0, "work was opened on words he never received");
  // Changed deliberately on 16 Dec, by the deploy lane, on main's instruction. This used to assert
  // that NOTHING was stored, because the text being stored was empty. But the turn is not empty from
  // where he sits: he reads the failure sentence, and a turn that spoke and left no row is a promise
  // with no row. So a failed turn must now leave a record of its failure and attempt to store the
  // sentence it spoke. The store itself cannot complete in this harness - the scripted fetch answers
  // no claim call - which is why the assertion is on the attempt to write rather than on the row.
  // A test that would pass with the behaviour deleted is a comment, not a test. This one did: the
  // reviewer deleted a persistTurn call on the tip and the file still reported 31 passed, because the
  // old assertion only asked whether SOME call in the payload mentioned "empty". It was also reading
  // a row from a different branch than the one it sat in. What follows is this branch's row, by its
  // fields; the branch that speaks the failure sentence has its own test below.
  //
  // 2. The attempt row says the turn was empty - the status, not a word appearing somewhere in the
  // payload - and its reason names the models that were actually tried, so a lane change shows up
  // here rather than in a table nobody reads.
  // 2. The attempt row for THIS branch, by its fields: an error, the block as the code, and the
  // reason in words. The old assertion looked for "empty" anywhere in the payload, which this row
  // satisfies through "empty_response" - so it was measuring a different branch than the one it sat
  // in, and it would have passed with the row deleted and any other empty-ish row present.
  const failedAttempt = calls.find((call) => call.includes("record_ai_model_attempt")) ?? "";
  assert(failedAttempt.length > 0, "a failed turn must leave an attempt row");
  const attemptBody = JSON.parse(failedAttempt.slice(failedAttempt.indexOf("{")));
  assertEquals(attemptBody.p_status, "error");
  assertEquals(attemptBody.p_error_code, "empty_response");
  assertEquals(attemptBody.p_error_reason, "the reply was only a work block");
});

// Everything above asserts the request this function builds. Whether Postgres accepts it - the CHECK
// on attempt_status, the content column, the row appearing in suly_messages for his conversation -
// cannot be seen from a scripted fetch. Named here so the half that did not run shows up in the test
// output instead of only in a commit message.
Deno.test.ignore("the failure sentence is a real row in suly_messages, not just a request (skipped: no database here)", () => {
  // Runs nowhere yet. It needs a project it may write to, which is the fresh-build comparison.
});

Deno.test("the classifier's own decision is untouched: a TOOL turn still leaves this path", async () => {
  const d = scriptedDeps([]);
  (d as { fetchImpl: (url: string, init?: RequestInit) => Promise<Response> }).fetchImpl = (url: string, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? init.body : "";
    if (body.includes("صنّف رسالة واحدة")) {
      return Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: "TOOL" } }] }), { status: 200 }));
    }
    if (url.includes("rpc/suly_lane_models")) {
      return Promise.resolve(new Response(JSON.stringify([32]), { status: 200 }));
    }
    if (url.includes("ai_models")) {
      return Promise.resolve(
        new Response(
          JSON.stringify([{ id: 32, provider_id: 9, model_identifier: "gpt-6-luna", name: "GPT-6 Luna" }]),
          { status: 200 },
        ),
      );
    }
    if (url.includes("suly_service_get_active_provider_key")) {
      return Promise.resolve(new Response(JSON.stringify([{ configured: true, key_id: "k", api_key: "sk-test" }]), { status: 200 }));
    }
    return Promise.resolve(new Response(JSON.stringify([{ base_url: "https://tokenharbor.ai/v1" }]), { status: 200 }));
  };
  const { door, orders } = doorRecorder();
  const answer = await askMinimalChat(d, input({ message: "ابعت ايميل لأحمد" }), { workDoor: door });
  assertEquals(answer, { kind: "not_applicable" });
  assertEquals(orders.length, 0);
});


Deno.test("the reply's own token count is written down, not parsed and dropped", async () => {
  // The reply is the call he pays for on every message, and its usage was parsed by the provider call
  // and then never passed to the record: every direct_path row was a call that cost money with no
  // count on it, while the judgement side call recorded its tokens. This asserts the number reaches
  // the row.
  const calls: string[] = [];
  const d = deps([]);
  let index = 0;
  const scripted = [
    new Response(JSON.stringify([{ configured: true, key_id: "k", api_key: "sk-test" }]), { status: 200 }),
    new Response(JSON.stringify([{ base_url: "https://tokenharbor.ai/v1" }]), { status: 200 }),
    new Response(
      JSON.stringify({
        choices: [{ message: { content: "مسا النور يا حبي، نورت." } }],
        usage: { prompt_tokens: 1615, completion_tokens: 12 },
      }),
      { status: 200 },
    ),
    new Response("{}", { status: 200 }),
    new Response("{}", { status: 201 }),
    new Response("{}", { status: 200 }),
    new Response("{}", { status: 201 }),
  ];
  (d as { fetchImpl: (url: string, init?: RequestInit) => Promise<Response> }).fetchImpl = withClassifier((
    url: string,
    init?: RequestInit,
  ) => {
    calls.push(`${url} ${init?.body ?? ""}`);
    return Promise.resolve(scripted[index++] ?? new Response("{}", { status: 200 }));
  });
  const answer = await askMinimalChat(d, input());
  assert(answer.kind === "answered", JSON.stringify(answer));
  const attempt = calls.find((call) => call.includes("record_ai_model_attempt")) ?? "";
  assert(attempt.includes('"p_prompt_tokens":1615'), attempt);
  assert(attempt.includes('"p_completion_tokens":12'), attempt);
});

// The persona is the one thing every message pays for on this path, and it grew back once already
// after a compression. This pins the size: an edit that adds to it fails here, loudly, with the
// number, instead of quietly costing a tenth of a kuruş on every message he sends.
Deno.test("the persona stays inside its measured size, and a growth fails with the number", () => {
  const chars = [...MINIMAL_CHAT_PERSONA].length;
  // Measured on 15 Dec night: 2,133 characters, and the number moved on purpose in the commit that
  // made the character one shared constant. What moved it: the compression of 5682874d had taken
  // out five load-bearing lines - the warmth register, the barrier against false familiarity, the
  // length law, the answer-first law, and the sentence saying safety, tools and approvals are not
  // affected by style - and they are back, together with the exact self-introduction and the
  // machinery rule. The previous limit, 1,607, was a limit on the compressed text and it could only
  // stay if the behaviour stayed out.
  //
  // This is the floor now, and it is the same floor on both paths because both prompts interpolate
  // `SOLINA_CHARACTER`. Anything further has to come out of behaviour, not out of padding: if this
  // limit moves, the number in this message moves with it, on purpose, in a commit someone can read.
  const limit = 2133;
  assert(
    chars <= limit,
    `the persona grew to ${chars} characters, over its ${limit} limit. Every message pays for it: compress, do not add.`,
  );
  // And what makes her voice survives every compression, character for character.
  for (const kept of [
    "أنا سولينا، مساعدتك الشخصية وصاحبتك",
    "اللي بتكلميه راجل",
    "بتتكلمي عن نفسك بالمؤنث",
    "مش بتقولي إنك خلصت",
    // The character is one shared constant now, so this is the router's wording of the same law:
    // every number carries its source in the same sentence.
    "بمصدره في نفس الجملة",
    // Same law, the router's conjugation now that both prompts share one text: what returns or
    // costs waits for his word first.
    "بتستني كلمته الأول",
    // The address rule, with the example that carries the masculine «إنت». It was in the original
    // and the compression dropped the example, and within an hour she was writing «تحبي» and «شوفي».
    "قولّي إنت",
    "إنتي ست، وبتتكلمي عن نفسك بالمؤنث",
    INTERNALS_RULE,
    // The two rules added on 15 Dec night, each from a live failure: a state she never read, and a
    // Japanese fragment inside an Arabic word.
    // The state rule is one constant shared with the router's identity block, so the assertion is
    // about the constant being included, not about a sentence that could drift in either prompt.
    STATE_CLAIM_RULE,
    "مفيش ولا حرف من خط تاني جوه الكلمة",
    "متوعديش بحاجة مفيش أداة تعملها",
  ]) {
    assert(MINIMAL_CHAT_PERSONA.includes(kept), `the compression dropped "${kept}"`);
  }
});

// The window is six, and what it drops is kept as his own words rather than lost. A model-written
// summary would cost a call on every turn, which is the thing the window is saving.
Deno.test("what the window dropped is kept as his own words, and it sits before the work block", () => {
  const history = [
    { role: "user" as const, content: "عايز أظبط ميزانية الشهر" },
    { role: "assistant" as const, content: "تمام، هات الأرقام" },
    { role: "user" as const, content: "الإيجار ٨٠٠٠" },
    { role: "assistant" as const, content: "سجلته" },
    { role: "user" as const, content: "والأكل ٣٠٠٠" },
    { role: "assistant" as const, content: "سجلته" },
    { role: "user" as const, content: "والباقي وفره" },
    { role: "assistant" as const, content: "تمام" },
  ];
  const digest = historyDigestFor(history);
  assert(digest.includes("عايز أظبط ميزانية الشهر"), "the subject of the thread was dropped");
  assert(!digest.includes("والباقي وفره"), "a message inside the window must not be repeated in the digest");

  const body = buildMinimalChatBody(input({ history }), "ذاكرة", workBlockInstruction(), "offer", digest);
  const system = body.messages[0].content as string;
  assertEquals(body.messages.filter((message) => message.role === "system").length, 1);
  const personaAt = system.indexOf(MINIMAL_CHAT_PERSONA);
  const memoryAt = system.indexOf("ذاكرة");
  const digestAt = system.indexOf("قبل كده في نفس المحادثة");
  const workAt = system.indexOf(workBlockInstruction());
  assert(memoryAt > personaAt, "memory after the persona");
  assert(digestAt > memoryAt, "the digest after memory");
  assert(workAt > digestAt, "the work block last");
});

Deno.test("a short conversation carries no digest at all", () => {
  assertEquals(historyDigestFor([{ role: "user", content: "ازيك" }]), "");
  assertEquals(historyDigestFor([]), "");
});

// The address is the most visible thing in the product: she is built to talk like an Egyptian to a
// man, and one feminine verb in a sentence is the loudest possible tell. This is not a grammar
// checker; it is the exact regression that happened on 15 Dec night, pinned so it cannot come back
// quietly. Her own speech is first person feminine and always allowed - only the address to him is
// checked here.
Deno.test("the persona never addresses him in the feminine", () => {
  const leaked = ["تحبي", "شوفي", "افتاحي", "لقيتي", "قولّي إنتي", "خدي"];
  for (const form of leaked) {
    assert(
      !MINIMAL_CHAT_PERSONA.includes(form),
      `the persona addresses him in the feminine with "${form}". He is a man: خاطبيه بالمذكر في كل جملة.`,
    );
  }
  // And the rule that makes that true is present, with its example.
  assert(MINIMAL_CHAT_PERSONA.includes("خاطبيه بالمذكر"), "the address rule is gone");
  assert(MINIMAL_CHAT_PERSONA.includes("قولّي إنت"), "the masculine example is gone");
});

// --- the routing question ------------------------------------------------------------------------

Deno.test("the classifier asks for a live fact, not only for an action on his accounts", () => {
  // The failing turn ("today's news") was answered on the path that has no search and no clock, and
  // it answered 2025 as if it were today. The classifier's question is what decides that, so it asks
  // about live facts as well as about actions.
  assert(TURN_CLASSIFIER_SYSTEM.includes("أخبار النهاردة"), TURN_CLASSIFIER_SYSTEM);
  assert(TURN_CLASSIFIER_SYSTEM.includes("سعر"), TURN_CLASSIFIER_SYSTEM);
  assert(TURN_CLASSIFIER_SYSTEM.includes("معلومة حية"), TURN_CLASSIFIER_SYSTEM);
  // And it still keeps the link case on the direct path, which is the one that was measured.
  assert(TURN_CLASSIFIER_SYSTEM.includes("لينك"), TURN_CLASSIFIER_SYSTEM);
});

// The branch the reviewer's deletion left unguarded. It is the one that speaks when the loop tried
// every model and none returned text: it must store the sentence he read as the turn's answer, and
// its attempt row must say the turn was empty and name the models that were tried. Reaching it needs
// the loop switched on, which is a flag read per isolate, so the flag is set and removed inside the
// test and nothing outside it sees the change.
Deno.test("a loop where every model fails still speaks, and leaves the sentence and the reason behind", async () => {
  Deno.env.set("S0LY_DIRECT_LOOP", "on");
  try {
    const calls: string[] = [];
    const d = scriptedDeps([], calls);
    (d as { fetchImpl: (url: string, init?: RequestInit) => Promise<Response> }).fetchImpl = (url: string, init?: RequestInit) => {
      const body = typeof init?.body === "string" ? init.body : "";
      calls.push(`${url} ${body}`.trim());
      if (body.includes("صنّف رسالة واحدة")) {
        return Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: "TOOL" } }] }), { status: 200 }));
      }
      if (url.includes("rpc/suly_lane_models")) return Promise.resolve(new Response(JSON.stringify([32]), { status: 200 }));
      if (url.includes("ai_models")) {
        return Promise.resolve(new Response(JSON.stringify([{ id: 32, provider_id: 9, model_identifier: "gpt-6-luna", name: "GPT-6 Luna" }]), { status: 200 }));
      }
      if (url.includes("suly_service_get_active_provider_key")) {
        return Promise.resolve(new Response(JSON.stringify([{ configured: true, key_id: "k", api_key: "sk-test" }]), { status: 200 }));
      }
      if (url.includes("ai_providers")) return Promise.resolve(new Response(JSON.stringify([{ base_url: "https://tokenharbor.ai/v1" }]), { status: 200 }));
      if (url.includes("chat/completions")) return Promise.resolve(new Response("upstream is having a moment", { status: 500 }));
      return Promise.resolve(new Response("{}", { status: 200 }));
    };
    const answer = await askMinimalChat(d, input({ message: MAILBOX_QUESTION }));
    assertEquals(answer, { kind: "failed", reason: "provider_http_500" });

    // The sentence he read is the turn's answer, stored, character for character. Delete the
    // persistTurn call in the failure branch and this goes red.
    const spokenRow = calls.find((call) => call.includes("/rest/v1/suly_messages")) ?? "";
    assert(spokenRow.length > 0, "a failed turn must store the sentence it spoke");
    const spokenBody = JSON.parse(spokenRow.slice(spokenRow.indexOf("{")));
    assertEquals(spokenBody.role, "assistant");
    assertEquals(spokenBody.content, MINIMAL_CHAT_FAILURE_SENTENCE, "the stored answer is not the sentence he read");

    // The attempt row: empty as a status, the provider's own code as the code, and a reason that
    // names the models tried rather than saying "it failed".
    const failedAttempt = calls.find((call) => call.includes("record_ai_model_attempt")) ?? "";
    assert(failedAttempt.length > 0, "a failed turn must leave an attempt row saying it was empty");
    const attemptBody = JSON.parse(failedAttempt.slice(failedAttempt.indexOf("{")));
    assertEquals(attemptBody.p_status, "empty");
    assertEquals(attemptBody.p_error_code, "provider_http_500");
    const named = /^every model in the chat lane was tried and none returned text \((.+)\)$/.exec(attemptBody.p_error_reason ?? "");
    assert(named, `the reason must name the models tried, and it says: ${attemptBody.p_error_reason}`);
    assertEquals(named[1].split(",").map((entry) => entry.trim()), ["gpt-6-luna"]);
  } finally {
    Deno.env.delete("S0LY_DIRECT_LOOP");
  }
});

// Everything above asserts the request this function builds. Whether Postgres accepts it - the CHECK
// on attempt_status, the content column, the row appearing in suly_messages for his conversation -
// cannot be seen from a scripted fetch. Named here so the half that did not run shows up in the test
// output instead of only in a commit message.
Deno.test.ignore("the failure sentence is a real row in suly_messages, not just a request (skipped: no database here)", () => {
  // Runs nowhere yet. It needs a project it may write to, which is the fresh-build comparison.
});

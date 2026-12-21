import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  askMinimalChat,
  buildMinimalChatBody,
  isDirectPathEligible,
  historyDigestFor,
  turnNeedsTools,
  type TurnClassifierReading,
  MINIMAL_CHAT_MODEL,
  MINIMAL_CHAT_PERSONA,
  MINIMAL_CHAT_FAILURE_SENTENCE,
  MINIMAL_CHAT_MODEL_ID,
  workSentenceFor,
  sourcesLineFor,
  MINIMAL_CHAT_TIMEOUT_MS,
  TURN_CLASSIFIER_SYSTEM,
} from "./minimal_chat.ts";
import type { AgentInput } from "./agent.ts";
import { workBlockInstruction } from "../_shared/chat_work.ts";
import { INTERNALS_RULE, STATE_CLAIM_RULE } from "../_shared/state_claim_rule.ts";
import { resetLoopFlagCache } from "../_shared/direct_loop.ts";
import { MEMORY_EXTRACTION_SYSTEM } from "./minimal_memory.ts";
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
  // The system message is the persona plus the two rules every path carries; the persona is first,
  // character for character. Equality with the bare persona is no longer the shape - see the order
  // test above for what the message must contain and in which order.
  assertEquals(body.messages[0].role, "system");
  assert(String(body.messages[0].content).startsWith(MINIMAL_CHAT_PERSONA));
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

// ---------------------------------------------------------------------------
// The harness: one fetch backend, and every answer in it is keyed by the URL it is for.
//
// Until 16 Dec this file had four backends - `deps`, `scriptedDeps`, and two tests that replaced
// `fetchImpl` with an array of their own - and all four answered by position: the first call got the
// first Response, the second got the second. A row added at the door is one more call, so it moved
// every answer below it, and the suite went red in ways that said nothing about the change. That is
// why four attempts at converting this file one test at a time failed: the door row hit whichever
// backends had not been converted yet.
//
// There is one backend now and it has no queue. A call to a URL no test scripted throws with the URL
// in the message, so a test cannot stay green by spending an answer that belonged to another call.
// Adding a row at the door is one more route in the table; every other route stays where it was.
// ---------------------------------------------------------------------------

const SUPABASE = "https://project.supabase.co";
/** The endpoint `resolveKey` builds from the provider row below: the reply and the judgement. */
const MODEL_URL = "https://tokenharbor.ai/v1/chat/completions";
/**
 * The routing question and the memory judgement go to the same endpoint as the reply, so the body is
 * what tells them apart. Each marker is the first line of the prompt it comes from, because a newline
 * inside a JSON string is escaped and would never be found in the body.
 */
const CLASSIFIER_MARK = TURN_CLASSIFIER_SYSTEM.split("\n")[0].slice(0, 40);
const JUDGEMENT_MARK = MEMORY_EXTRACTION_SYSTEM.split("\n")[0].slice(0, 40);

/** One URL's answer. Called per request, so two calls to one URL are two fresh Responses. */
type Reply = (url: string, init?: RequestInit) => Response | Promise<Response>;
type Routes = Record<string, Reply>;

/** A body, built fresh on every call: a Response body can only be read once. */
function jsonBody(body: unknown, status = 200): Reply {
  return () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
}

/** The empty 2xx a write answers with. */
function accepted(status = 200): Reply {
  return () => new Response("{}", { status });
}

/** A refusal that is an answer: the provider or the database said no, in these words. */
function refused(status: number, body = ""): Reply {
  return () => new Response(body, { status });
}

/** A call that never answered at all. */
function unreachable(reason: string): Reply {
  return () => Promise.reject(new Error(reason));
}

/** What she said, and what it cost when the provider said. */
function said(text: string, usage?: { prompt_tokens: number; completion_tokens: number }): Reply {
  return jsonBody({ choices: [{ message: { content: text } }], ...(usage ? { usage } : {}) });
}

/**
 * The model endpoint: the routing question, the memory judgement, and the reply, told apart by the
 * body. One URL and one route - the classifier is asked before the reply on every turn, and a
 * positional queue would have to know that in advance.
 */
function modelRoute(reply: Reply, classify: Reply = said("CHAT")): Reply {
  return (url, init) => {
    const body = typeof init?.body === "string" ? init.body : "";
    if (body.includes(CLASSIFIER_MARK)) return classify(url, init);
    if (body.includes(JUDGEMENT_MARK)) {
      // A turn with nothing to remember. The judgement is its own lane with its own tests; here it
      // answers "nothing", so a plain turn stays a plain turn instead of failing on an unread model.
      return jsonBody({
        choices: [{ message: { content: "[]" } }],
        usage: { prompt_tokens: 0, completion_tokens: 0 },
      })(url, init);
    }
    return reply(url, init);
  };
}

/** Every call made to a URL no test scripted, so a swallow cannot hide one. The last test reads it. */
const UNSCRIPTED: string[] = [];

/**
 * The one backend.
 *
 * The longest matching key wins, so "/rest/v1/suly_messages" cannot answer
 * "/rest/v1/suly_message_model_log". A URL that matches no key throws, and the throw names the URL.
 */
function scripted(routes: Routes, calls: string[] = []): (url: string, init?: RequestInit) => Promise<Response> {
  const keys = Object.keys(routes).sort((a, b) => b.length - a.length);
  return async (url: string, init?: RequestInit) => {
    calls.push(`${url} ${init?.body ?? ""}`.trim());
    const key = keys.find((candidate) => url.includes(candidate));
    if (!key) {
      const missed = `unscripted fetch: ${url}`;
      UNSCRIPTED.push(missed);
      throw new Error(
        `${missed} - no route in this test matches it. Declare the answer in the route table; there is no queue to fall back on.`,
      );
    }
    return await routes[key](url, init);
  };
}

/**
 * The calls every plain turn makes, answered once here by URL: the lane table, the provider key, the
 * memory read and its stamp, the four rows a delivered turn writes, its attempt row, its judgement
 * row and the decline log. A test overrides the URL it is about; the door tests override none.
 */
function theTurn(reply: Reply): Routes {
  return {
    "/rest/v1/rpc/suly_lane_models": jsonBody([32]),
    // The lane read that carries each model's key: one round trip instead of three on the direct path.
    "/rest/v1/rpc/suly_lane_models_with_key": jsonBody([
      { id: 32, provider_id: 9, model_identifier: "gpt-6-luna", name: "GPT-6 Luna", api_key: "sk-test" },
    ]),
    "/rest/v1/ai_models": jsonBody([{ id: 32, provider_id: 9, model_identifier: "gpt-6-luna", name: "GPT-6 Luna" }]),
    "/rest/v1/rpc/suly_service_get_active_provider_key": jsonBody([{ configured: true, key_id: "k", api_key: "sk-test" }]),
    "/rest/v1/ai_providers": jsonBody([{ base_url: "https://tokenharbor.ai/v1" }]),
    "/rest/v1/suly_direct_loop": jsonBody([]),
    // The loop reads its resume row on every turn it keeps. Scripted here so a turn that runs with
    // the flag on is a turn that answers from the script, not one that reaches the live project.
    "/rest/v1/suly_direct_resume": jsonBody([]),
    "/rest/v1/rpc/suly_memory_context": jsonBody({ person: [], conversation: [], work: { state: [], entries: [] }, company: [], self: [] }),
    "/rest/v1/agent_memories": jsonBody([]),
    "/rest/v1/suly_conversations": jsonBody([]),
    "/rest/v1/rpc/suly_memory_write": jsonBody("memory-1"),
    "/rest/v1/rpc/suly_memory_stamp": jsonBody("stamp-1"),
    "/rest/v1/rpc/suly_memory_settle": jsonBody("memory-1"),
    "/rest/v1/rpc/suly_memory_stamp_drop": jsonBody(true),
    "/rest/v1/rpc/suly_claim_ai_request": accepted(),
    "/rest/v1/suly_messages": accepted(201),
    "/rest/v1/rpc/suly_finish_ai_request": accepted(),
    // The door opens a row at entry and closes it in a finally, so this route has to answer with
    // the row it just created - an insert that returns nothing is a turn whose close cannot name it.
    "/rest/v1/suly_ai_request_events": jsonBody([{ id: 1 }], 201),
    "/rest/v1/rpc/record_ai_model_attempt": accepted(),
    "/rest/v1/ai_model_attempt_logs": accepted(201),
    "/rest/v1/suly_message_model_log": accepted(201),
    // The classifier's own row: written once per turn, beside the attempt rows. Declared here so the
    // route table stays the one list of every call a turn makes.
    "/rest/v1/tool_execution_logs": accepted(201),
    // Where a write that failed says so: a rejected classifier row leaves one of these instead of a
    // silent zero.
    "/rest/v1/suly_turn_failures": accepted(201),
    [MODEL_URL]: modelRoute(reply),
  };
}

/** A turn that answers as `reply` says, with `overrides` replacing the URLs this test is about. */
function deps(reply: Reply, overrides: Routes = {}, calls: string[] = []) {
  return {
    config: {
      supabaseUrl: SUPABASE,
      serviceRoleKey: "service",
      anonKey: "anon",
      agentUrl: `${SUPABASE}/functions/v1/ai-router`,
    },
    session: { forUser: () => Promise.reject(new Error("not used")) },
    fetchImpl: scripted({ ...theTurn(reply), ...overrides }, calls),
  } as never;
}

Deno.test("the measured reply comes back as the answer, marked minimal", async () => {
  const answer = await askMinimalChat(deps(said("مسا النور يا حبي، نورت.")), input());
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

// The dead lane costs one answer, not three: the key is in the lane's own row, so a lane whose first
// key is gone must not spend a second lookup learning that. This is the 1.07s per turn that the
// direct path was paying while it could not open.
Deno.test("an exhausted first key is refused without asking for the key again", async () => {
  const calls: string[] = [];
  const answer = await askMinimalChat(
    deps(said("ازيك"), {
      "/rest/v1/rpc/suly_lane_models_with_key": jsonBody([
        { id: 32, provider_id: 9, model_identifier: "gpt-6-luna", name: "GPT-6 Luna", api_key: null },
      ]),
    }, calls),
    input(),
  );
  assertEquals(answer, { kind: "not_applicable" });
  assertEquals(
    calls.filter((url) => url.includes("suly_service_get_active_provider_key")).length,
    0,
    "the turn asked for a key the lane row had already said was gone",
  );
  assertEquals(
    calls.filter((url) => url.includes("suly_lane_models_with_key")).length,
    1,
    "the lane was read more than once",
  );
});

Deno.test("no key means the router runs instead", async () => {
  const answer = await askMinimalChat(
    deps(said("لم تُقرأ"), {
      "/rest/v1/rpc/suly_service_get_active_provider_key": jsonBody([{ configured: true, key_id: null, api_key: null }]),
      "/rest/v1/rpc/suly_lane_models_with_key": jsonBody([
        { id: 32, provider_id: 9, model_identifier: "gpt-6-luna", name: "GPT-6 Luna", api_key: null },
      ]),
    }),
    input(),
  );
  assertEquals(answer, { kind: "not_applicable" });
});

// An empty lane is not a lane whose key is gone. Reading apiKey off undefined threw a TypeError,
// which the door records under its own generic failure - so the one thing a stopped direct path says
// is that something failed, not which part. The answer names it instead.
Deno.test("a lane that comes back with no usable row is refused by name, not thrown", async () => {
  const answer = await askMinimalChat(
    deps(said("ازيك"), {
      "/rest/v1/rpc/suly_lane_models_with_key": jsonBody([32]),
    }),
    input(),
  );
  assertEquals(answer, { kind: "failed", reason: "chat_lane_empty", status: "error" });
});

Deno.test("a provider refusal is a failure the turn owns, not a handover", async () => {
  const answer = await askMinimalChat(deps(refused(500, "{\"error\":\"boom\"}")), input());
  assertEquals(answer, { kind: "failed", reason: "provider_http_500", status: "error" });
});

Deno.test("the turn is recorded before the answer is handed back", async () => {
  const calls: string[] = [];
  const answer = await askMinimalChat(deps(said("مسا النور يا حبي، نورت."), {}, calls), input());
  assert(answer.kind === "answered");
  const joined = calls.join("\n");
  assert(joined.includes("suly_claim_ai_request"), "claim");
  assert(joined.includes("/rest/v1/suly_messages"), "her message row");
  assert(joined.includes("suly_finish_ai_request"), "finish");
  assert(joined.includes("suly_ai_request_events"), "the event every lane reads");
  assert(joined.includes("record_ai_model_attempt"), "the attempt");
  // Her reply is the only row this turn writes to suly_messages. A second write there is a row in
  // the wrong place - a begin row, a decline, an attempt - and this is the test that says so.
  assertEquals(
    calls.filter((call) => call.includes("/rest/v1/suly_messages")).length,
    1,
    "her reply is the only row this turn writes to suly_messages",
  );
});

Deno.test("a failed direct call records why, and hands over to the router", async () => {
  const calls: string[] = [];
  const answer = await askMinimalChat(
    deps(refused(429, JSON.stringify({ error: { message: "rate limit" } })), {}, calls),
    input(),
  );
  assertEquals(answer.kind, "failed");
  const attempt = calls.find((call) => call.includes("record_ai_model_attempt")) ?? "";
  assert(attempt.includes("provider_http_429"), attempt);
  assert(!calls.some((call) => call.includes("suly_claim_ai_request")), "no request row for a turn that did not answer");
});

Deno.test("a call that never answered ends the turn, because there is no cap to retry around", async () => {
  const calls: string[] = [];
  const answer = await askMinimalChat(deps(unreachable("The signal has been aborted"), {}, calls), input());
  assertEquals(answer, { kind: "failed", reason: "model_timeout", status: "error" });
  assertEquals(calls.filter((call) => call.includes("record_ai_model_attempt")).length, 1);
});

Deno.test("the only bound on the direct call is a safety net, not a budget", () => {
  // Live calls on 15 Dec answered in 3.6-6.5 s, so the cap sits above that and far below the
  // 24 s the router path took on a two-word message.
  assert(MINIMAL_CHAT_TIMEOUT_MS >= 45_000);
});

Deno.test("a command never reaches the provider", async () => {
  const calls: string[] = [];
  const answer = await askMinimalChat(deps(said("لم تُقرأ"), {}, calls), input({ message: "/start" }));
  assertEquals(answer, { kind: "not_applicable" });
  // The one call a refused turn makes is the decline row: a command never reaches a model, and the
  // log table is how a decline stops being invisible.
  assert(!calls.some((call) => call.includes(MODEL_URL)), calls.join("\n"));
  // The door's own row is the second thing a turn writes, and it is not a model call: it says the
  // turn started and then that it was declined. Named here rather than filtered away silently.
  assertEquals(
    calls.filter((call) =>
      !call.includes("/rest/v1/suly_message_model_log") && !call.includes("/rest/v1/suly_ai_request_events")
    ).length,
    0,
    calls.join("\n"),
  );
});

// The loop is one environment variable and one cache, and neither is reset between files. Three
// tests failed on a runner and passed on a laptop because of it: the verdict depended on what ran
// before them, not on the code. A test that needs the loop off now says so, and puts back what it
// found, so its verdict is its own.
async function withLoopOff<T>(run: () => Promise<T>): Promise<T> {
  const before = Deno.env.get("S0LY_DIRECT_LOOP");
  Deno.env.delete("S0LY_DIRECT_LOOP");
  resetLoopFlagCache();
  try {
    return await run();
  } finally {
    if (before !== undefined) Deno.env.set("S0LY_DIRECT_LOOP", before);
    resetLoopFlagCache();
  }
}

Deno.test("a turn the model calls a tool request goes to the router without answering", async () => {
  await withLoopOff(async () => {
    const calls: string[] = [];
    const answer = await askMinimalChat(
      deps(said("لم تُقرأ"), { [MODEL_URL]: modelRoute(said("لم تُقرأ"), said("TOOL")) }, calls),
      input({ message: "ابعت ايميل لأحمد" }),
    );
    assertEquals(answer, { kind: "not_applicable" });
    // The routing question was asked and the reply never was: a TOOL turn leaves this path.
    assertEquals(calls.filter((call) => call.includes(MODEL_URL)).length, 1, calls.join("\n"));
    assert(calls.some((call) => call.includes(MODEL_URL) && call.includes(CLASSIFIER_MARK)), "the routing question");
  });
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
  // The persona is first, character for character, and the two rules every path carries follow it -
  // which is the point of putting them in the one builder both paths use.
  const plain = String(buildMinimalChatBody(input()).messages[0].content);
  assert(plain.startsWith(MINIMAL_CHAT_PERSONA));
  // No instruction about sources or narration rides in the system message any more: the rules were
  // deleted rather than replaced, and the sources line is code's. This asserts the absence, because
  // the failure mode was a sentence coming back.
  assert(!plain.includes("بمصدره في نفس الجملة"), "the citation instruction is back in the persona");
  assert(!plain.includes("هتعمله"), "the instruction to promise is back");
});

Deno.test("a reply that hands off work: he reads her words, and the order is opened once, after they are stored", async () => {
  // The handoff reaches an account only when the account is named in the list. The test names the
  // account it uses, exactly as the environment does for a real one.
  Deno.env.set("S0LY_CHAT_WORK_USERS", "*");
  const calls: string[] = [];
  const { door, orders } = doorRecorder();
  const answer = await askMinimalChat(deps(said(WORK_REPLY), {}, calls), input({ message: MAILBOX_QUESTION }), { workDoor: door });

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
  Deno.env.delete("S0LY_CHAT_WORK_USERS");
});

Deno.test("no block, no work: a reply that answers leaves the door shut", async () => {
  const { door, orders } = doorRecorder();
  const answer = await askMinimalChat(deps(said("مسا النور يا حبي، نورت.")), input({ message: MAILBOX_QUESTION }), { workDoor: door });
  assert(answer.kind === "answered");
  assertEquals(orders.length, 0);
});

Deno.test("no door, no instruction, and no work even if the model writes a block", async () => {
  const answer = await askMinimalChat(deps(said(WORK_REPLY)), input({ message: MAILBOX_QUESTION }));
  assert(answer.kind === "answered");
  // The answer is a union of the success and failure shapes; read it only after saying which.
  assert(answer.answer.ok, "the direct path refused instead of answering");
  if (!answer.answer.ok) return;
  assert(!answer.answer.text.includes("```"));
});

// The handoff opens on a conversation flagged is_test, without an account on the list of real ones.
// The flag rides on the turn (the channel reads it off the conversation row); the cast is only because
// that field and this line land in separate patches, and it reads exactly the same before and after.
Deno.test("a test conversation opens the handoff with an empty list, a real one does not", async () => {
  const { door, orders } = doorRecorder();
  const asTest = { ...input({ message: MAILBOX_QUESTION }), conversationIsTest: true } as unknown as AgentInput;
  const testTurn = await askMinimalChat(deps(said(WORK_REPLY)), asTest, { workDoor: door });
  assert(testTurn.kind === "answered");
  assertEquals(orders.length, 1, "a test conversation did not open the handoff");

  const { door: plainDoor, orders: plainOrders } = doorRecorder();
  const plainTurn = await askMinimalChat(deps(said(WORK_REPLY)), input({ message: MAILBOX_QUESTION }), { workDoor: plainDoor });
  assert(plainTurn.kind === "answered");
  assertEquals(plainOrders.length, 0, "an ordinary conversation got the handoff without being on the list");
});

// The classifier reports itself on every call, failures included. Without the reading, "the reply is
// slow" cannot be split into the classifier and the answer - which is the number this row exists for.
Deno.test("the classifier reports its verdict, its time and what it read", async () => {
  const readings: TurnClassifierReading[] = [];
  const answer = (content: string) => async () =>
    new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200, headers: { "Content-Type": "application/json" } });

  const chat = await turnNeedsTools(answer("chat") as never, "https://x/v1", "k", "ازيك", (r) => readings.push(r));
  assertEquals(chat, false);
  assertEquals(readings[0].verdict, "CHAT");
  assertEquals(readings[0].chars, 4);
  assert(readings[0].ms >= 0, "the reading carried no time");

  const tool = await turnNeedsTools(answer("TOOL") as never, "https://x/v1", "k", "الدولار بكام النهاردة", (r) => readings.push(r));
  assertEquals(tool, true);
  assertEquals(readings[1].verdict, "TOOL");

  const refused = await turnNeedsTools((async () => new Response("no", { status: 500 })) as never, "https://x/v1", "k", "الطقس بكرة", (r) => readings.push(r));
  assertEquals(refused, true);
  assertEquals(readings[2].verdict, "TOOL");
  assertEquals(readings[2].raw, "http_500");

  const threw = await turnNeedsTools((async () => { throw new Error("socket"); }) as never, "https://x/v1", "k", "مين رئيس مصر", (r) => readings.push(r));
  assertEquals(threw, true);
  assertEquals(readings[3].verdict, "TOOL");
  assert(readings[3].raw.startsWith("threw:"), "a thrown call was not reported as thrown");

  const noisy = await turnNeedsTools(answer("chat") as never, "https://x/v1", "k", "ازيك", () => { throw new Error("logger"); });
  assertEquals(noisy, false);
});

// The row itself: one per turn, carrying the verdict, the time and the model, written by the turn and
// not by the test.
Deno.test("a turn writes one classifier row with its verdict and its time", async () => {
  const calls: string[] = [];
  const answer = await askMinimalChat(deps(said("مسا النور يا حبي، نورت."), {}, calls), input());
  assert(answer.kind === "answered");
  const row = calls.filter((entry) => entry.startsWith(`${SUPABASE}/rest/v1/tool_execution_logs`));
  assertEquals(row.length, 1, "a turn wrote no classifier row, or wrote more than one");
  const body = JSON.parse(row[0].slice(row[0].indexOf("{")));
  assertEquals(body.tool_name, "turn_classifier");
  assertEquals(body.user_id, "u1");
  assertEquals(body.status, "success");
  assert(typeof body.latency_ms === "number", "the row carried no time");
  assertEquals(JSON.parse(body.result).verdict, "CHAT");
  assertEquals(JSON.parse(body.args).chars, "مسا الفل يا حبي".length);
});

// A classifier row that cannot be written is said, not swallowed: the reply stands, and the failure
// lands in suly_turn_failures so "zero rows" can never mean "the write was lost".
// A decline tied to a message the table has no row for was rejected whole: the branch vanished and
// the turn looked like it simply went to the router. The row that names the branch outranks the
// message it points at, so one retry without it still says which door closed.
Deno.test("a decline whose message row is missing is still written, without the message id", async () => {
  const bodies: string[] = [];
  const rows: { status: number }[] = [];
  const depsWith = deps(said("مرحبا"), {
    "/rest/v1/suly_message_model_log": (_url: string, init?: RequestInit) => {
      const body = String(init?.body ?? "");
      bodies.push(body);
      const rejected = !body.includes('"message_id":null');
      rows.push({ status: rejected ? 409 : 201 });
      return Promise.resolve(new Response(rejected ? '{"message":"fk"}' : "{}", { status: rejected ? 409 : 201 }));
    },
  }, []);
  const answer = await askMinimalChat(
    depsWith,
    { ...input(), userMessageId: "11111111-1111-1111-1111-111111111111", executionMode: "agent" } as AgentInput,
  );
  assert(answer.kind === "not_applicable");
  const decline = bodies.filter((b) => b.includes("direct_path"));
  assertEquals(decline.length, 2, "the decline was not retried without the message id");
  assert(decline[1].includes('"message_id":null'), "the retry still carried the message id");
  assert(decline[1].includes('"error_code":"not_eligible"'), "the retry lost the branch");
});

Deno.test("a rejected classifier row is recorded as a failure, and the reply still goes out", async () => {
  const calls: string[] = [];
  const answer = await askMinimalChat(
    deps(said("مسا النور يا حبي، نورت."), {
      "/rest/v1/tool_execution_logs": () => Promise.resolve(new Response("nope", { status: 500 })),
    }, calls),
    input(),
  );
  assert(answer.kind === "answered");
  if (!answer.answer.ok) return;
  assertEquals(answer.answer.text, "مسا النور يا حبي، نورت.");
  const failure = calls.filter((entry) => entry.startsWith(`${SUPABASE}/rest/v1/suly_turn_failures`));
  assertEquals(failure.length, 1, "a rejected classifier row left no failure row");
  const body = JSON.parse(failure[0].slice(failure[0].indexOf("{")));
  assertEquals(body.step, "classifier_row");
  assertEquals(body.user_id, "u1");
  assert(String(body.reason).includes("classifier row rejected"), "the failure row does not say what was rejected");
});

Deno.test("a queue that is down costs him nothing he already read", async () => {
  const door: MinimalChatWorkDoor = {
    handOff: () => Promise.reject(new Error("queue unavailable")),
  };
  const answer = await askMinimalChat(deps(said(WORK_REPLY)), input({ message: MAILBOX_QUESTION }), { workDoor: door });
  assert(answer.kind === "answered");
  // The answer is a union of the success and failure shapes; read it only after saying which.
  assert(answer.answer.ok, "the direct path refused instead of answering");
  if (!answer.answer.ok) return;
  assertEquals(answer.answer.text, "هبصلك على الميل دلوقتي وأقولك اللي فيه.");
});

// The door's row: opened before anything in the turn can fail, closed in a finally with what actually
// happened. Asserted by the BODY of both calls, not by the fact that a call was sent - the reviewer's
// first reduction, and the reason the old assertions in this file were reading rows from branches
// they never reached.
function doorRow(calls: string[], pattern: RegExp): Record<string, unknown> {
  const call = calls.find((entry) => pattern.test(entry.split(" ")[0])) ?? "";
  assert(call.length > 0, `no call matched ${pattern}`);
  return JSON.parse(call.slice(call.indexOf("{")));
}

Deno.test("the door opens a row before the answer and closes it with what happened", async () => {
  const calls: string[] = [];
  const answer = await askMinimalChat(deps(said("مسا النور يا حبي، نورت."), {}, calls), input());
  assert(answer.kind === "answered");
  const opened = doorRow(calls, /\/rest\/v1\/suly_ai_request_events$/);
  assertEquals(opened.status, "started");
  assertEquals(opened.user_id, "u1");
  assertEquals(opened.conversation_id, "c1");
  assertEquals(opened.model_id, MINIMAL_CHAT_MODEL_ID);
  assertEquals(opened.duration_ms, 0);
  const closed = doorRow(calls, /\/rest\/v1\/suly_ai_request_events\?id=eq\.1/);
  assertEquals(closed.status, "answered");
  assertEquals(closed.error_summary, null);
  assert(typeof closed.duration_ms === "number", "the row must carry how long the turn took");
});

Deno.test("a turn this path never asked closes as not_asked, and says so", async () => {
  // Not "declined": on this path the model was never asked. A decline is something a provider says, and
  // writing the two the same way is what made a row that asked nobody look like a strong model refusing
  // every search turn.
  const calls: string[] = [];
  const answer = await askMinimalChat(deps(said("لم تُقرأ"), {}, calls), input({ message: "/start" }));
  assertEquals(answer, { kind: "not_applicable" });
  const closed = doorRow(calls, /\/rest\/v1\/suly_ai_request_events\?id=eq\.1/);
  assertEquals(closed.status, "not_asked");
  assertEquals(closed.error_summary, "no_request_made");
});

Deno.test("an empty answer closes as empty, and a provider failure closes as error", async () => {
  // Two diseases, two words. On 16 Dec they were indistinguishable in the record, which is why the
  // first diagnosis of the night was wrong.
  const emptyCalls: string[] = [];
  const onlyBlock = "```work\n{\"objective\": \"افتح الميل\", \"expected_seconds\": 30}\n```";
  const empty = await askMinimalChat(deps(said(onlyBlock), {}, emptyCalls), input({ message: MAILBOX_QUESTION }), { workDoor: doorRecorder().door });
  assertEquals(empty, { kind: "failed", reason: "empty_response", status: "empty" });
  assertEquals(doorRow(emptyCalls, /\/rest\/v1\/suly_ai_request_events\?id=eq\.1/).status, "empty");

  const errorCalls: string[] = [];
  const failed = await askMinimalChat(deps(refused(500, "{\"error\":\"boom\"}"), {}, errorCalls), input());
  assertEquals(failed, { kind: "failed", reason: "provider_http_500", status: "error" });
  const closed = doorRow(errorCalls, /\/rest\/v1\/suly_ai_request_events\?id=eq\.1/);
  assertEquals(closed.status, "error");
  assert(typeof closed.error_summary === "string" && closed.error_summary.length > 0, "an error row says why");
});

Deno.test("a row that cannot be written does not take the answer away, and is recorded as its own failure", async () => {
  // The mistake made once tonight with the reply persist, not to be made twice: the record write is
  // never allowed to decide whether he gets an answer.
  const calls: string[] = [];
  const d = deps(said("مسا النور يا حبي، نورت."), {}, calls);
  const inner = (d as { fetchImpl: (url: string, init?: RequestInit) => Promise<Response> }).fetchImpl;
  (d as { fetchImpl: (url: string, init?: RequestInit) => Promise<Response> }).fetchImpl = (url: string, init?: RequestInit) => {
    if (url.includes("/rest/v1/suly_ai_request_events") && !url.includes("?id=eq.")) {
      calls.push(`${url} ${init?.body ?? ""}`.trim());
      return Promise.resolve(new Response("nope", { status: 500 }));
    }
    return inner(url, init);
  };
  const answer = await askMinimalChat(d, input());
  assert(answer.kind === "answered", JSON.stringify(answer));
  const failure = calls.find((call) => call.includes("record_ai_model_attempt") && call.includes("turn_row_not_written")) ?? "";
  assert(failure.length > 0, "a turn whose row could not be written must say so somewhere");
});


// The composer: the only sentence about work, and it exists only when the row does. A test that only
// checked the present case would pass on the old code, where the sentence was hers and the row was
// whatever happened next.
Deno.test("no row, no sentence about work - and a row, a sentence", () => {
  // Nothing ran: she says nothing about work. This is the case that produced «أنا هدور لك» with
  // nothing behind it.
  assertEquals(workSentenceFor([]), null);
  // A step that FAILED is not a row that says work was done.
  assertEquals(workSentenceFor([{ tool: "web.search", status: "error" }]), null);
  assertEquals(workSentenceFor([{ tool: "gmail.read", status: "ok" }]), null, "a read is not announced");
  // A reminder row exists, so the sentence may exist - and it is the code's, not hers.
  assertEquals(workSentenceFor([{ tool: "task.create", status: "ok" }]), "التذكير اتسجل عندي.");
  // A search ran, so the sentence about the search may exist.
  assertEquals(workSentenceFor([{ tool: "web.search", status: "ok" }]), "البحث ده اللي وصلني دلوقتي.");
  // A failed search beside a successful reminder: the reminder is the row that exists.
  assertEquals(
    workSentenceFor([{ tool: "web.search", status: "error" }, { tool: "task.create", status: "ok" }]),
    "التذكير اتسجل عندي.",
  );
});

Deno.test("the sources line is written from rows, and renders nothing when there are none", () => {
  assertEquals(sourcesLineFor([]), null, "no rows, no line");
  assertEquals(sourcesLineFor([{ url: "  " }]), null, "a row with no url is not a source");
  const line = sourcesLineFor([
    { url: "https://www.youm7.com/x", title: "اليوم السابع", published: "2026-12-16" },
    { url: "https://example.com/y" },
    { url: "" },
  ]);
  assertEquals(
    line,
    // Owner's ruling, 20 Dec: a source that is not Egyptian says so beside its link. example.com is
    // the fixture's foreign host, so the marker is part of the expected line now.
    "المصادر:\n- اليوم السابع — https://www.youm7.com/x (2026-12-16)\n- https://example.com/y · مصدر مش مصري",
  );
});
Deno.test("a reply that is only a block is not delivered and opens nothing", async () => {
  const calls: string[] = [];
  const { door, orders } = doorRecorder();
  const onlyBlock = "```work\n{\"objective\": \"افتح الميل\", \"expected_seconds\": 30}\n```";
  const answer = await askMinimalChat(deps(said(onlyBlock), {}, calls), input({ message: MAILBOX_QUESTION }), { workDoor: door });
  assertEquals(answer, { kind: "failed", reason: "empty_response", status: "empty" });
  assertEquals(orders.length, 0, "work was opened on words he never received");
  // Changed deliberately on 16 Dec, by the deploy lane, on main's instruction. This used to assert
  // that NOTHING was stored, because the text being stored was empty. But the turn is not empty from
  // where he sits: he reads the failure sentence, and a turn that spoke and left no row is a promise
  // with no row. So a failed turn must leave a record of its failure. On this path the turn returns
  // before any reply row is written, so the record that exists is the attempt row that names the
  // reason - which is what this asserts, and the harness now answers every write the turn does make,
  // so a missing row here means the turn really did not write one.
  //
  // And it reads THIS branch's row by its fields. The old assertion looked for "empty" anywhere in
  // the payload, which this row satisfies through "empty_response" - so it was satisfied by a word,
  // not by the row, and it would have passed with the row deleted and any other empty-ish row there.
  const failedAttempt = calls.find((call) => call.includes("record_ai_model_attempt")) ?? "";
  assert(failedAttempt.length > 0, "a failed turn must leave an attempt row");
  const attemptBody = JSON.parse(failedAttempt.slice(failedAttempt.indexOf("{")));
  assertEquals(attemptBody.p_status, "error");
  assertEquals(attemptBody.p_error_code, "empty_response");
  assertEquals(attemptBody.p_error_reason, "the reply was only a work block");
});

// The branch the reviewer's deletion left unguarded: the loop tried every model and none returned
// text. It must store the sentence he read as the turn's answer, and its attempt row must say the
// turn was empty and name the models tried. Reaching it needs the loop switched on, which is a flag
// read per isolate, so it is set and removed inside this test and nothing outside it sees it.
Deno.test("a loop where every model fails still speaks, and leaves the sentence and the reason behind", async () => {
  Deno.env.set("S0LY_DIRECT_LOOP", "on");
  try {
    const calls: string[] = [];
    const failing: Reply = () => Promise.resolve(new Response("upstream is having a moment", { status: 500 }));
    const answer = await askMinimalChat(
      deps(said("لم تُقرأ"), {
        [MODEL_URL]: modelRoute(failing, said("TOOL")),
        "/rest/v1/suly_direct_resume": jsonBody([]),
      }, calls),
      input({ message: MAILBOX_QUESTION }),
    );
    assertEquals(answer, { kind: "failed", reason: "provider_http_500", status: "empty" });

    // The sentence he read is the turn's answer, stored, character for character. Delete the
    // persistTurn call in the failure branch and this fails.
    const spokenRow = calls.find((call) => call.includes("/rest/v1/suly_messages")) ?? "";
    assert(spokenRow.length > 0, "a failed turn must store the sentence it spoke");
    const spokenBody = JSON.parse(spokenRow.slice(spokenRow.indexOf("{")));
    assertEquals(spokenBody.role, "assistant");
    assertEquals(spokenBody.content, MINIMAL_CHAT_FAILURE_SENTENCE, "the stored answer is not the sentence he read");

    // The attempt row: empty as a status, the provider's own code as the code, and a reason that
    // names the models tried instead of saying "it failed". Delete the recordAttempt call and this
    // fails.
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

Deno.test("the classifier's own decision is untouched: a TOOL turn still leaves this path", async () => {
  const calls: string[] = [];
  const { door, orders } = doorRecorder();
  const answer = await askMinimalChat(
    deps(said("لم تُقرأ"), { [MODEL_URL]: modelRoute(said("لم تُقرأ"), said("TOOL")) }, calls),
    input({ message: "ابعت ايميل لأحمد" }),
    { workDoor: door },
  );
  assertEquals(answer, { kind: "not_applicable" });
  assertEquals(orders.length, 0);
  assert(calls.some((call) => call.includes(MODEL_URL) && call.includes(CLASSIFIER_MARK)), "the routing question");
});


Deno.test("the reply's own token count is written down, not parsed and dropped", async () => {
  // The reply is the call he pays for on every message, and its usage was parsed by the provider call
  // and then never passed to the record: every direct_path row was a call that cost money with no
  // count on it, while the judgement side call recorded its tokens. This asserts the number reaches
  // the row.
  const calls: string[] = [];
  const answer = await askMinimalChat(
    deps(said("مسا النور يا حبي، نورت.", { prompt_tokens: 1615, completion_tokens: 12 }), {}, calls),
    input(),
  );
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
  // Moved on 16 Dec from 2,133 to 2220: the two persona sentences were rewritten on main's approval,
  // so that the knowledge carve-out lives in one place (line 28) and the memory clause only narrows what
  // the memory is about. That is a change to his persona, made by him, and the number moves with it.
  // Moved on 16 Dec from 2220 to 2251: main replaced the promise clause of STATE_CLAIM_RULE, because
  // read as written it allowed a promise whenever a tool existed, whether or not it was ever called -
  // the licence behind an empty user_tasks and a sentence saying the reminder was set. The new clause
  // is 31 characters longer and the floor moves with it. Nothing was padded to fill the gap.
  // Moved on 16 Dec from 2251 to 2452: two rules, both of them measured failures on that day. The
  // record rule (a triple name, a Latin trade name and a founding year read out to a stranger who had
  // asked what the company is) now reaches every role, not only the owner's block, so it is a shared
  // constant on this path too; and the state rule names «ما عندكيش», the shape of the false voice
  // denial, which its list of shapes did not cover. The rule was compressed once already before the
  // number moved - 45 characters came out of it - and what is left is one sentence per failure.
  // Moved again on 16 Dec from 2452 to 2607 for the third rule of the same round: «لو كنتي عملتِ حاجة
  // زعلتك أو مضايقاك، أنا آسفة» - a man addressed in the feminine, in a reply that mixed both. The
  // address rule is a shared constant now, so this path carries it too; the clause about her own
  // sentences was left out because the character already says she speaks in the feminine, and only
  // the part about him and the mixing is here.
  // Moved on 16 Dec from 2607 to 2606: the address rule gained the formal-address prohibition
  // («يا فندم»، «حضراتك»، «سيدي»، «تحت أمرك» - he asked for a friend, not an assistant) and lost the
  // clause that restated what the shared ADDRESS_RULE already says.
  // Moved on 17 Dec from 2606 to 2617: the completion law came back after the reviewer showed that
  // STATE_CLAIM_RULE does not cover it, and it restored the first item of the three-item list. The
  // growth is the law itself; the words around it were compressed by the same amount they could be
  // without breaking a phrase another test pins. Deliberate, in a commit that says why.
  const limit = 2617;
  assert(
    chars <= limit,
    `the persona grew to ${chars} characters, over its ${limit} limit. Every message pays for it: compress, do not add.`,
  );
  // And what makes her voice survives every compression, character for character.
  for (const kept of [
    "أنا سولينا، مساعدتك الشخصية وصاحبتك",
    "اللي بتكلميه راجل",
    "بتتكلمي عن نفسك بالمؤنث",
    // «مش بتقولي إنك خلصت» was on this list until 17 Dec, when the owner cut it: STATE_CLAIM_RULE says
    // it more precisely, is in every prompt shape and has its own test, and the weaker copy went. What
    // the compression may never drop instead: the participles she was still getting wrong on the door.
    "محتاجة، قادرة",
    // Same law, the router's conjugation now that both prompts share one text: what returns or
    // costs waits for his word first.
    "بتستني كلمته الأول",
    // The address rule, with an example that actually marks the gender. It used to pin «قولّي إنت»,
    // which reads the same for a man and a woman - so the pin guarded a shape that could not show him
    // his gender, and the address leaked into the feminine on this path anyway. 17 Dec: «إنت جرّبت».
    "إنت جرّبت",
    "إنتي ست، وبتتكلمي عن نفسك بالمؤنث",
    INTERNALS_RULE,
    // The two rules added on 15 Dec night, each from a live failure: a state she never read, and a
    // Japanese fragment inside an Arabic word.
    // The state rule is one constant shared with the router's identity block, so the assertion is
    // about the constant being included, not about a sentence that could drift in either prompt.
    STATE_CLAIM_RULE,
    "مفيش ولا حرف من خط تاني جوه الكلمة",
    "متوعديش بحاجة غير لما نتيجة أداة في الدور ده تقول إنها اتسجلت",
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
  // It pinned «قولّي إنت» until 17 Dec. That example is the same in the masculine and the feminine, so
  // it never showed the model his gender: the pin held a string, not the behaviour. The example is
  // «إنت جرّبت» now, which is his and not hers, and the test pins that.
  assert(MINIMAL_CHAT_PERSONA.includes("إنت جرّبت"), "the masculine example is gone");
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

// The one thing a positional queue could do that this backend cannot: answer a call nobody scripted.
// A miss throws, and it also lands in UNSCRIPTED, because a turn that catches its own fetch error
// would otherwise swallow the throw and leave a green suite that proves less than it says. This runs
// last and names every URL that went unscripted.
Deno.test("every call the suite made was scripted, and an unscripted one is named here", () => {
  assertEquals(UNSCRIPTED, []);
});

// The row, through the door, with the field that says what it is.
//
// The reviewer planted the original defect on 22 Dec: both call sites changed from "queued" to
// "success" and the whole suite stayed green, because every test closed the decision and the contract
// and none closed what the call writes. So this drives `askMinimalChat` with no judgement lane - the
// state that produced `queued` in the first place - and reads the attempt row's own field.
Deno.test("a turn with no judgement lane writes its attempt row as queued, not as success", async () => {
  const posted: Record<string, unknown>[] = [];
  const answer = await askMinimalChat(
    deps(said("تمام يا حبيبي."), {
      // The lane read fails, so `judgementModel` returns null and the turn takes the queued path.
      "/rest/v1/rpc/suly_lane_models": () => Promise.resolve(new Response("{}", { status: 500 })),
      // Where the deferred write goes. Without it the queue answers nothing and the turn is a loss.
      "/rest/v1/agent_task_jobs": accepted(201),
      "/rest/v1/rpc/record_ai_model_attempt": (url: string, init?: RequestInit) => {
        if (typeof init?.body === "string") posted.push(JSON.parse(init.body));
        return Promise.resolve(new Response("{}", { status: 200 }));
      },
    }),
    input(),
  );
  assertEquals(answer.kind, "answered");
  const queued = posted.filter((row) => row.p_error_code === "memory_write_queued");
  assertEquals(queued.length, 1, `expected one queued attempt row, got ${JSON.stringify(posted)}`);
  assertEquals(queued[0].p_status, "queued", `the row must say queued, not success: ${JSON.stringify(queued[0])}`);
  assertEquals(queued[0].p_turn_id, "m1", `the row must carry the turn id: ${JSON.stringify(queued[0])}`);
});

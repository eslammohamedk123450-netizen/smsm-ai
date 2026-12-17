import {
  type AgentDeps,
  askAgent,
  askAgentStream,
  buildAgentBody,
  isRepeatedChunk,
  requestIdFor,
} from "./agent.ts";
import { readConfig } from "./config.ts";
import type { SessionProvider } from "./session.ts";
import { assert, assertEquals } from "./test_support.ts";

const env = (key: string): string | undefined => ({
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_ANON_KEY: "anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
  TELEGRAM_BOT_TOKEN: "123:token",
  TELEGRAM_WEBHOOK_SECRET: "secret",
}[key]);

const config = readConfig(env);

const session: SessionProvider = {
  forUser: () =>
    Promise.resolve({
      accessToken: "user-access-token",
      expiresAt: Date.now() + 3_600_000,
    }),
};

/**
 * The chat lane is read from the table now, so every fake must be able to answer it.
 *
 * A lane that returns nothing makes the direct path fail honestly, which is the behaviour we want in
 * production and the wrong thing to let a router test trip over: these tests are about what happens
 * after the direct path declines, so the lane answers here and the provider key is left unanswered on
 * purpose, exactly as it was before the lane existed.
 */
function withChatLane(
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>,
): (url: string, init?: RequestInit) => Promise<Response> {
  return (url, init) => {
    const href = String(url);
    // The lane and its key in one answer, ahead of the plain lane read this url contains.
    if (href.includes("rpc/suly_lane_models_with_key")) {
      return Promise.resolve(jsonResponse([{ id: 32, provider_id: 9, model_identifier: "gpt-6-luna", name: "GPT-6 Luna", api_key: "sk-test" }]));
    }
    if (href.includes("rpc/suly_lane_models")) return Promise.resolve(jsonResponse([32]));
    if (href.includes("/ai_models")) {
      return Promise.resolve(
        jsonResponse([{ id: 32, provider_id: 9, model_identifier: "gpt-6-luna", name: "GPT-6 Luna" }]),
      );
    }
    return fetchImpl(url, init);
  };
}

function deps(
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>,
): AgentDeps {
  return { config, session, fetchImpl: withChatLane(fetchImpl) };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

Deno.test("the request body is the app's chat request, field for field", () => {
  const body = buildAgentBody({
    userId: "user-1",
    userEmail: "user@example.com",
    conversationId: "11111111-1111-4111-8111-111111111111",
    userMessageId: "22222222-2222-4222-8222-222222222222",
    history: [{ role: "user", content: "قبل كده" }, {
      role: "assistant",
      content: "أيوه",
    }],
    message: "سؤال جديد",
  });
  assertEquals(Object.keys(body).sort(), [
    "conversation_id",
    "execution_mode",
    "messages",
    "model_profile_key",
    "request_id",
    "routing_mode",
    "stream",
    "surface",
    "user_message_id",
  ]);
  assertEquals(body.execution_mode, "auto");
  assertEquals(body.routing_mode, "auto");
  assertEquals(body.model_profile_key, "auto");
  assertEquals(body.stream, false);
  assertEquals(body.request_id, "22222222-2222-4222-8222-222222222222");
  assertEquals(body.messages, [
    { role: "user", content: "قبل كده" },
    { role: "assistant", content: "أيوه" },
    { role: "user", content: "سؤال جديد" },
  ]);
});

Deno.test("a retried message keeps its request id", () => {
  assertEquals(
    requestIdFor("33333333-3333-4333-8333-333333333333"),
    "33333333-3333-4333-8333-333333333333",
  );
  const generated = requestIdFor(null);
  assertEquals(/^[0-9a-f-]{36}$/.test(generated), true);
});

Deno.test("a good answer comes back as text", async () => {
  const answer = await askAgent(
    deps(() =>
      Promise.resolve(jsonResponse({
        model_identifier: "gemini-2.5-flash",
        response: {
          choices: [{ message: { role: "assistant", content: "أهلاً بيك" } }],
        },
      }))
    ),
    {
      userId: "user-1",
      userEmail: null,
      conversationId: null,
      userMessageId: "22222222-2222-4222-8222-222222222222",
      history: [],
      message: "ازيك",
    },
  );
  assertEquals(answer, {
    ok: true,
    text: "أهلاً بيك",
    model: "gemini-2.5-flash",
  });
});

Deno.test("the call carries the user's session, never the service role key", async () => {
  let seen: { url: string; headers: Record<string, string> } | null = null;
  await askAgent(
    deps((url, init) => {
      seen = { url, headers: (init?.headers ?? {}) as Record<string, string> };
      return Promise.resolve(
        jsonResponse({
          response: { choices: [{ message: { content: "ok" } }] },
        }),
      );
    }),
    {
      userId: "user-1",
      userEmail: null,
      conversationId: null,
      userMessageId: "22222222-2222-4222-8222-222222222222",
      history: [],
      message: "hi",
    },
  );
  assertEquals(seen!.url, "https://project.supabase.co/functions/v1/ai-router");
  assertEquals(seen!.headers.Authorization, "Bearer user-access-token");
  assertEquals(seen!.headers.apikey, "anon-key");
});

Deno.test("router failures map to codes the bot can explain", async () => {
  const cases: [number, string, string][] = [
    [401, "Invalid or expired user access token.", "auth"],
    [403, "This account is suspended.", "account"],
    [404, "Conversation not found or access denied.", "conversation"],
    [413, "Conversation context is too long.", "too_long"],
    [503, "الخدمة تحت الصيانة حاليًا.", "maintenance"],
    [502, "The selected model stream was interrupted.", "model"],
  ];
  for (const [status, error, expected] of cases) {
    const answer = await askAgent(
      deps(() => Promise.resolve(jsonResponse({ error }, status))),
      {
        userId: "user-1",
        userEmail: null,
        conversationId: null,
        userMessageId: "22222222-2222-4222-8222-222222222222",
        history: [],
        message: "hi",
      },
    );
    assertEquals(answer.ok, false);
    if (!answer.ok) assertEquals(answer.code, expected);
  }
});

Deno.test("a session that cannot be minted is an auth failure, not a crash", async () => {
  const answer = await askAgent(
    {
      config,
      session: {
        forUser: () => Promise.reject(new Error("generate_link_failed: 422")),
      },
      fetchImpl: withChatLane(() => Promise.resolve(jsonResponse({}))),
    },
    {
      userId: "user-1",
      userEmail: null,
      conversationId: null,
      userMessageId: "22222222-2222-4222-8222-222222222222",
      history: [],
      message: "hi",
    },
  );
  assertEquals(answer.ok, false);
  if (!answer.ok) assertEquals(answer.code, "auth");
});

Deno.test("a network failure is retryable", async () => {
  const answer = await askAgent(
    deps(() => Promise.reject(new Error("connection reset"))),
    {
      userId: "user-1",
      userEmail: null,
      conversationId: null,
      userMessageId: "22222222-2222-4222-8222-222222222222",
      history: [],
      message: "hi",
    },
  );
  assertEquals(answer.ok, false);
  if (!answer.ok) {
    assertEquals(answer.code, "network");
    assertEquals(answer.retryable, true);
  }
});

function sseResponse(frames: Record<string, unknown>[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`));
      }
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { "Content-Type": "text/event-stream; charset=utf-8" },
  });
}

const streamInput = {
  userId: "user-1",
  userEmail: "user@example.com",
  conversationId: "11111111-1111-4111-8111-111111111111",
  userMessageId: "22222222-2222-4222-8222-222222222222",
  history: [],
  message: "ازيك",
};

Deno.test("a streamed answer is reported as it grows, then returned whole", async () => {
  const seen: string[] = [];
  let sentBody: Record<string, unknown> = {};
  const answer = await askAgentStream(
    deps((_url, init) => {
      sentBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return Promise.resolve(sseResponse([
        { chunk: "أهلاً" },
        { chunk: " يا Admin" },
        { chunk: "، أنا تمام." },
        { done: true, model: "gpt-6-luna" },
      ]));
    }),
    streamInput,
    { onText: (text) => seen.push(text) },
  );
  assertEquals(seen, ["أهلاً", "أهلاً يا Admin", "أهلاً يا Admin، أنا تمام."]);
  assertEquals(answer, {
    ok: true,
    text: "أهلاً يا Admin، أنا تمام.",
    model: "gpt-6-luna",
  });
  assertEquals(sentBody.stream, true, "the ask is the same ask, in pieces");
});

Deno.test("a sentence the router sends twice is written once", async () => {
  // 13 Dec: he read the same phrase twice inside one answer. Whether the repaint came from her or
  // from our streaming paint, the chat must not show it twice.
  const seen: string[] = [];
  const phrase = "أنا هنا معاك، قولي إيه اللي حصل";
  const answer = await askAgentStream(
    deps(() =>
      Promise.resolve(sseResponse([
        { chunk: "تمام. " },
        { chunk: phrase },
        { chunk: phrase },
        { done: true },
      ]))
    ),
    streamInput,
    { onText: (text) => seen.push(text) },
  );
  assertEquals(answer, { ok: true, text: `تمام. ${phrase}`, model: null });
  assertEquals(seen, ["تمام. ", `تمام. ${phrase}`], "the repaint never reaches the paint");
});

Deno.test("a short repeat is still new words, and the threshold is the only line", () => {
  const phrase = "أنا هنا معاك";
  assert(!isRepeatedChunk("", phrase), "nothing has been said yet");
  assert(isRepeatedChunk(`تمام. ${phrase}`, phrase), "a phrase the answer ends with is a repaint");
  assert(!isRepeatedChunk("تمام. حاضر", "حاضر"), "a word under 12 characters is not a repaint");
  assert(
    !isRepeatedChunk(phrase, `تمام. ${phrase}`),
    "a chunk the answer does not end with is new words",
  );
});

Deno.test("a task line is not text, and never reaches the chat", async () => {
  const seen: string[] = [];
  const answer = await askAgentStream(
    deps(() =>
      Promise.resolve(sseResponse([
        { task: "تجهيز الرد", status: "running" },
        { chunk: "حاضر." },
        { done: true },
      ]))
    ),
    streamInput,
    { onText: (text) => seen.push(text) },
  );
  assertEquals(seen, ["حاضر."]);
  assertEquals(answer, { ok: true, text: "حاضر.", model: null });
});

Deno.test("the router's own sentence ends a streamed failure", async () => {
  const answer = await askAgentStream(
    deps(() =>
      Promise.resolve(sseResponse([
        { error: "حصلت مشكلة عندي، جرب تاني.", code: "stream_error", done: true },
      ]))
    ),
    streamInput,
  );
  assert(!answer.ok, "a stream that ended in an error is not an answer");
  if (!answer.ok) {
    assertEquals(answer.sentence, "حصلت مشكلة عندي، جرب تاني.");
    assertEquals(answer.routerCode, "stream_error");
  }
});

function brokenStream(chunk: string): Response {
  const encoder = new TextEncoder();
  // The first frame is handed over, then the connection dies on the next read - which is what a
  // dropped stream looks like from inside the reader: one good frame, then a throw.
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(
        encoder.encode(`data: ${JSON.stringify({ chunk })}\n\n`),
      );
    },
    pull(controller) {
      controller.error(new Error("the connection died mid-answer"));
    },
  });
  return new Response(body, {
    status: 200,
    headers: { "Content-Type": "text/event-stream; charset=utf-8" },
  });
}

Deno.test("a stream that breaks after text is a failure that keeps the text", async () => {
  const answer = await askAgentStream(
    deps(() => Promise.resolve(brokenStream("تمام يا Admin، أنا"))),
    streamInput,
    {},
  );
  assertEquals(answer.ok, false, "a broken stream is not a finished answer");
  if (answer.ok) return;
  assertEquals(answer.code, "network");
  assertEquals(answer.partial, "تمام يا Admin، أنا");
  assertEquals(answer.retryable, true);
});

Deno.test("a stream that breaks before any text is a plain failure", async () => {
  const answer = await askAgentStream(
    deps(() => Promise.resolve(brokenStream(""))),
    streamInput,
    {},
  );
  assertEquals(answer.ok, false);
  if (answer.ok) return;
  assertEquals(answer.partial, undefined);
});

Deno.test("the prompt path is left off the request unless the account is switched on", () => {
  const base = {
    userId: "user-1",
    userEmail: "user@example.com",
    conversationId: "11111111-1111-4111-8111-111111111111",
    userMessageId: "22222222-2222-4222-8222-222222222222",
    history: [],
    message: "سؤال",
  };
  assertEquals("prompt_mode" in buildAgentBody(base), false);
  assertEquals("prompt_mode" in buildAgentBody({ ...base, promptMode: null }), false);
  assertEquals(buildAgentBody({ ...base, promptMode: "pruned" }).prompt_mode, "pruned");
});

Deno.test("a turn with no inbound message row never reaches the model", async () => {
  // On 15 Dec a reply was delivered with no message from him behind it. Nothing in the path asked
  // whether there was anything to answer; the door to the provider is now shut for that turn.
  const urls: string[] = [];
  const answer = await askAgent(
    deps((url) => {
      urls.push(String(url));
      return Promise.resolve(jsonResponse({ response: { choices: [{ message: { content: "x" } }] } }));
    }),
    {
      userId: "user-1",
      userEmail: null,
      conversationId: null,
      userMessageId: null,
      history: [],
      message: "ازيك",
    },
  );
  assertEquals(
    urls.filter((url) => url.includes("chat/completions")).length,
    0,
    "the provider was asked with no message to answer",
  );
  assertEquals(answer.ok, false);
  assertEquals((answer as { code?: string }).code, "no_message");
});

import {
  type AgentDeps,
  askAgent,
  buildAgentBody,
  requestIdFor,
  requestIdForCallback,
} from "./agent.ts";
import { readConfig } from "./config.ts";
import type { SessionProvider } from "./session.ts";
import { assertEquals } from "./test_support.ts";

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

function deps(
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>,
): AgentDeps {
  return { config, session, fetchImpl };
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
    history: [{
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      role: "user",
      content: "قبل كده",
    }, {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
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

Deno.test("a tap is its own request and names the approval it is spending", () => {
  const approvalRequestId = "44444444-4444-4444-8444-444444444444";
  const body = buildAgentBody({
    conversationId: "11111111-1111-4111-8111-111111111111",
    userEmail: null,
    userMessageId: "22222222-2222-4222-8222-222222222222",
    history: [],
    message: "ابعت لأحمد: موعدنا بكرة",
    approval: { requestId: approvalRequestId, originalText: "ابعت لأحمد: موعدنا بكرة" },
  });
  // The row this turn claims is its own: reusing the earlier id made the router replay the question.
  assertEquals(body.request_id, "22222222-2222-4222-8222-222222222222");
  assertEquals(body.connector_approval_request_id, approvalRequestId);
  assertEquals(body.connector_approval_original_text, "ابعت لأحمد: موعدنا بكرة");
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
      userMessageId: null,
      history: [],
      message: "ازيك",
    },
  );
  assertEquals(answer, {
    ok: true,
    text: "أهلاً بيك",
    model: "gemini-2.5-flash",
    approval: null,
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
      userMessageId: null,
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
        userMessageId: null,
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
      fetchImpl: () => Promise.resolve(jsonResponse({})),
    },
    {
      userId: "user-1",
      userEmail: null,
      conversationId: null,
      userMessageId: null,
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
      userMessageId: null,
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

Deno.test("a re-delivered tap is the same request, a new tap is a new one", async () => {
  const first = await requestIdForCallback("callback-1");
  const retry = await requestIdForCallback("callback-1");
  const second = await requestIdForCallback("callback-2");
  assertEquals(first, retry, "a retried update must not claim a second request");
  assertEquals(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(first), true);
  if (first === second) throw new Error("two different taps must be two different requests");
});

Deno.test("the tap body carries the derived request id, not the asking turn's", () => {
  const askingId = "44444444-4444-4444-8444-444444444444";
  const tapId = "55555555-5555-4555-8555-555555555555";
  const body = buildAgentBody({
    conversationId: "11111111-1111-4111-8111-111111111111",
    userEmail: null,
    userMessageId: "22222222-2222-4222-8222-222222222222",
    history: [],
    message: "ابعت لأحمد: موعدنا بكرة",
    approval: { requestId: askingId, originalText: "ابعت لأحمد: موعدنا بكرة", tapRequestId: tapId },
  });
  assertEquals(body.request_id, tapId);
  assertEquals(body.connector_approval_request_id, askingId);
});

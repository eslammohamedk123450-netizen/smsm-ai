import { readConfig } from "./config.ts";
import { createHandler, secretsMatch } from "./handler.ts";
import { MemoryStore } from "./store.ts";
import { copy } from "./copy.ts";
import { MINIMAL_CHAT_MODEL, MINIMAL_CHAT_PERSONA } from "./minimal_chat.ts";
import type { SessionProvider } from "./session.ts";
import type { TelegramClient } from "./telegram_api.ts";
import {
  assert,
  assertEquals,
  assertIncludes,
  assertNotIncludes,
  FakeTelegram,
  telegramUpdate,
} from "./test_support.ts";
import { OWNED_SENTENCES, PRESSURE_ANSWER } from "../_shared/turn_failure.ts";
import { NO_TOOL_WORDS } from "../_shared/tool_need.ts";
import {
  CONNECTOR_DONE_WORDS,
  CONNECTOR_NOT_RUN_WORDS,
  CONNECTOR_UNKNOWN_WORDS,
} from "./connector-approval.ts";
import { APPROVED_WRITE_WORDS, type ApprovedWriteRefusal } from "../_shared/approved_write_execution.ts";

const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const GOOD_TOKEN = "good-user-token";
const SECRET = "webhook-secret";
const CHAT_ID = 555001;
const TELEGRAM_USER_ID = 777001;

interface RouterCall {
  authorization: string | null;
  apikey: string | null;
  body: Record<string, unknown>;
}

function makeHarness(options: {
  botToken?: string | null;
  router?: (call: RouterCall) => Response;
  now?: () => number;
  /** The answer the router gives, when a test cares what is in it. */
  answer?: string;
  /** Bytes our own bucket returns for an object URL; null = the object is not there. */
  storage?: Uint8Array | null;
  /** What the speech-to-text provider says was said in a recording. */
  transcript?: string;
  /** True when the transcription itself fails, so the recording cannot be heard. */
  transcriptionFails?: boolean;
  /** True when the mode cannot be written, so the chat has to be told the switch did not happen. */
  voiceModeFails?: boolean;
  /** The prompt path this account's row says it runs on. */
  promptMode?: "pruned";
  /** True when reading the prompt path throws, so the turn has to take the current path. */
  promptModeFails?: boolean;
  /** What the approved-write executor answers; the default says the write ran. */
  connectorWrite?: (input: { row: { requestId: string; payload: Record<string, unknown> | null }; userId: string }) => Promise<
    { ok: true; result: unknown } | { ok: false; reason: ApprovedWriteRefusal; words: string }
  >;


  /**
   * A provider key for the direct chat path. With it the harness answers that path, so a test can
   * read the exact body the model was sent and prove a turn never went to the router.
   */
  minimalChatKey?: string;
  /** How long a turn must have taken before the reflex reaction is placed. 0 in most tests. */
  reflexDelayMs?: number;
} = {}) {
  const clock = { value: 1_800_000_000_000 };
  const now = options.now ?? (() => clock.value);
  const env: Record<string, string> = {
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_ANON_KEY: "anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
    TELEGRAM_WEBHOOK_SECRET: SECRET,
    TELEGRAM_PUBLIC_BASE_URL:
      "https://project.supabase.co/functions/v1/telegram-webhook",
  };
  if (options.botToken !== null) {
    env.TELEGRAM_BOT_TOKEN = options.botToken ?? "123:token";
  }
  const config = readConfig((key) => env[key]);

  const store = new MemoryStore(now);
  if (options.voiceModeFails) {
    store.setVoiceMode = () => Promise.reject(new Error("voice mode write failed"));
  }
  if (options.promptMode) store.setPromptMode(USER_ID, options.promptMode);
  if (options.promptModeFails) {
    store.promptMode = () => Promise.reject(new Error("prompt mode read failed"));
  }
  const telegram = new FakeTelegram();
  const routerCalls: RouterCall[] = [];
  /** Every body the direct chat path posted, in order: the request the model actually received. */
  const minimalChatBodies: Record<string, unknown>[] = [];
  /** The one-word routing questions asked before those, kept apart from the answers. */
  const classifierBodies: Record<string, unknown>[] = [];
  /** Documents the channel kept, and jobs it opened, as the database would have them. */
  const keptDocuments: Record<string, unknown>[] = [];
  const queuedJobs: Record<string, unknown>[] = [];
  const otherCalls: string[] = [];
  const connectorWrites: Array<{ row: { requestId: string; payload: Record<string, unknown> | null }; userId: string }> = [];
  const pending: Promise<void>[] = [];

  const session: SessionProvider = {
    forUser: () =>
      Promise.resolve({
        accessToken: GOOD_TOKEN,
        expiresAt: now() + 3_600_000,
      }),
  };

  const fetchImpl = (url: string, init?: RequestInit): Promise<Response> => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (url.endsWith("/auth/v1/user")) {
      const authorized = headers.Authorization === `Bearer ${GOOD_TOKEN}`;
      return Promise.resolve(
        new Response(
          JSON.stringify(
            authorized
              ? { id: USER_ID, email: "qa@smsm-ai.example" }
              : { error: "invalid token" },
          ),
          { status: authorized ? 200 : 401 },
        ),
      );
    }
    if (url.endsWith("/functions/v1/ai-router")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<
        string,
        unknown
      >;
      const call = {
        authorization: headers.Authorization ?? null,
        apikey: headers.apikey ?? null,
        body,
      };
      routerCalls.push(call);
      const custom = options.router?.(call);
      if (custom) return Promise.resolve(custom);
      return Promise.resolve(
        new Response(
          JSON.stringify({
            response: {
              choices: [{
                message: {
                  role: "assistant",
                  content: options.answer ?? "ده رد الوكيل.",
                },
              }],
            },
          }),
          { status: 200 },
        ),
      );
    }
    if (url.includes("/storage/v1/object/suly-media/")) {
      otherCalls.push(url);
      if (options.storage === null) {
        return Promise.resolve(new Response("not found", { status: 404 }));
      }
      return Promise.resolve(
        new Response(
          (options.storage ?? new Uint8Array([80, 75, 3, 4])) as unknown as BodyInit,
          { status: 200 },
        ),
      );
    }
    if (url.endsWith("/rest/v1/rpc/suly_lane_models_with_key")) {
      // The lane and its key in one answer. A test that wants the key gone sets minimalChatKey to an
      // empty string, and the empty key is what the turn refuses.
      return Promise.resolve(
        new Response(
          JSON.stringify([
            {
              id: 32,
              provider_id: 9,
              model_identifier: "gpt-6-luna",
              name: "GPT-6 Luna",
              api_key: options.minimalChatKey ?? "sk-test",
            },
          ]),
          { status: 200 },
        ),
      );
    }
    if (url.endsWith("/rest/v1/rpc/suly_lane_models")) {
      // The chat lane is read from the table, so every fake answers it. The provider key below is
      // still the thing that decides whether the direct path runs at all.
      return Promise.resolve(new Response(JSON.stringify([32]), { status: 200 }));
    }
    if (url.includes("/rest/v1/ai_models?")) {
      return Promise.resolve(
        new Response(
          JSON.stringify([{ id: 32, provider_id: 9, model_identifier: "gpt-6-luna", name: "GPT-6 Luna" }]),
          { status: 200 },
        ),
      );
    }
    if (url.endsWith("/rest/v1/rpc/suly_service_get_active_provider_key")) {
      return Promise.resolve(
        new Response(JSON.stringify([{ api_key: options.minimalChatKey ?? "" }]), {
          status: 200,
        }),
      );
    }
    if (url.includes("/rest/v1/reference_documents")) {
      // The document store, as the router writes it: one row, then its parts. What was stored is
      // remembered, so the by-conversation lookup answers the way the database would.
      if (String(init?.method ?? "GET").toUpperCase() === "POST") {
        keptDocuments.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        return Promise.resolve(
          new Response(JSON.stringify([{ id: "doc-1" }]), {
            status: 201,
            headers: { "content-type": "application/json" },
          }),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify(
            keptDocuments.length > 0
              ? [{ id: "doc-1", name: "notes.md", telegram_file_id: "file-2" }]
              : [],
          ),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
    }
    if (url.includes("/rest/v1/agent_task_jobs")) {
      queuedJobs.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return Promise.resolve(
        new Response(JSON.stringify([{ id: "job-1" }]), {
          status: 201,
          headers: { "content-type": "application/json" },
        }),
      );
    }
    if (url.includes("/rest/v1/reference_document_parts")) {
      return Promise.resolve(new Response(JSON.stringify([]), { status: 201 }));
    }
    if (url.includes("/rest/v1/ai_providers?")) {
      return Promise.resolve(new Response(JSON.stringify([]), { status: 200 }));
    }
    if (url.endsWith("/chat/completions")) {
      const posted = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      // The routing question is a four-token call to the same model, asked before the answer is
      // built. It is not an answer, so it is recorded apart and answered the way the model would:
      // this is conversation, not a tool call.
      // Her judgement, asked once after the reply has gone out: a separate internal question,
      // not an answer and not a second attempt at one.
      if (
        Array.isArray(posted.messages) &&
        String((posted.messages as { role: string; content: string }[])[0]?.content ?? "")
            .includes("اقري رسالة صاحب الحساب")
      ) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ choices: [{ message: { role: "assistant", content: '{"memories":[]}' } }] }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      if (posted.max_tokens === 4) {
        classifierBodies.push(posted);
        // Two four-token questions exist: whether the turn needs a tool, and whether it takes the
        // offer. The model answers each in its own voice; the harness answers both as the model would.
        const asked = String((posted.messages as { role: string; content: string }[])[0]?.content ?? "");
        const answer = asked.includes("موافقة على العرض") || asked.includes("عايز يعمل إيه في الملف")
          ? "YES"
          : "CHAT";
        return Promise.resolve(
          new Response(
            JSON.stringify({ choices: [{ message: { role: "assistant", content: answer } }] }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      minimalChatBodies.push(posted);
      return Promise.resolve(
        new Response(
          JSON.stringify({
            choices: [{ message: { role: "assistant", content: "ده ردها المباشر." } }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
    }
    if (url.endsWith("/rest/v1/rpc/suly_service_vault_use_secret")) {
      return Promise.resolve(
        new Response(JSON.stringify("speech-key"), { status: 200 }),
      );
    }
    if (url === "https://api.groq.com/openai/v1/audio/transcriptions") {
      if (options.transcriptionFails) {
        return Promise.resolve(
          new Response(JSON.stringify({ error: "unavailable" }), { status: 503 }),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            text: options.transcript ?? "أنا زهقان من الشغل النهاردة وعايز أفضفض",
            language: "ar",
            duration: 4.2,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
    }
    if (url === "https://api.sws.speechify.com/v1/audio/speech") {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            audio_data: btoa("voice-bytes"),
            audio_format: "mp3",
            speech_marks: [{ start: 0, end: 1200, value: "x" }],
          }),
          { status: 200 },
        ),
      );
    }
    otherCalls.push(url);
    return Promise.resolve(
      new Response(JSON.stringify({ ok: false }), { status: 404 }),
    );
  };

  const handler = createHandler({
    config,
    store,
    telegram: telegram as unknown as TelegramClient,
    session,
    fetchImpl,
    now,
    reflexDelayMs: options.reflexDelayMs ?? 0,
    logger: () => {},
    background: (task) => {
      pending.push(task);
    },
    connectorWrite: async (input) => {
      connectorWrites.push(input);
      const write = options.connectorWrite ??
        (async () => ({ ok: true as const, result: { toolSlug: "GMAIL_SEND_MESSAGE" } }));
      return await write(input);
    },
  });

  /**
   * A second handler over the same store: what the platform starts when it spins up another instance.
   * Its in-memory Set of seen updates is empty, which is the whole reason the durable claim exists.
   */
  function freshInstance() {
    const second = createHandler({
      config,
      store,
      telegram: telegram as unknown as TelegramClient,
      session,
      fetchImpl,
      now,
      logger: () => {},
      background: (task) => {
        pending.push(task);
      },
      connectorWrite: async () => ({ ok: true as const, result: { toolSlug: "GMAIL_SEND_MESSAGE" } }),
    });
    return async (update: Record<string, unknown>): Promise<Response> => {
      const response = await second(
        new Request("https://project.supabase.co/functions/v1/telegram-webhook", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Telegram-Bot-Api-Secret-Token": SECRET,
          },
          body: JSON.stringify(update),
        }),
      );
      await settle();
      return response;
    };
  }

  async function settle(): Promise<void> {
    while (pending.length > 0) {
      const batch = pending.splice(0, pending.length);
      await Promise.all(batch);
    }
  }

  async function webhook(
    update: Record<string, unknown>,
    secret: string | null = SECRET,
  ): Promise<Response> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (secret !== null) headers["X-Telegram-Bot-Api-Secret-Token"] = secret;
    const response = await handler(
      new Request("https://project.supabase.co/functions/v1/telegram-webhook", {
        method: "POST",
        headers,
        body: JSON.stringify(update),
      }),
    );
    await settle();
    return response;
  }

  async function completeLink(
    token: string,
    secret: string,
  ): Promise<Response> {
    const response = await handler(
      new Request(
        "https://project.supabase.co/functions/v1/telegram-webhook/link/complete",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ t: secret, access_token: token }),
        },
      ),
    );
    await settle();
    return response;
  }

  /**
   * A link secret, minted the way /link used to mint it.
   *
   * /link now tells the person where to get a code, so the URL flow is exercised through the
   * store directly: the endpoints must keep working for anyone holding an older link.
   */
  async function startLinking(): Promise<string> {
    const issued = await store.issueLinkRequest(TELEGRAM_USER_ID, CHAT_ID, 15);
    return issued.secret;
  }

  /** The transcript the chat keeps for the conversation it is in. */
  async function storedUserMessages(): Promise<string[]> {
    const conversationId = await store.getConversationId(CHAT_ID);
    if (!conversationId) return [];
    return (await store.recentMessages(conversationId, 50))
      .filter((row) => row.role === "user")
      .map((row) => row.content);
  }

  return {
    handler,
    config,
    store,
    storedUserMessages,
    telegram,
    routerCalls,
    minimalChatBodies,
    classifierBodies,
    keptDocuments,
    queuedJobs,
    otherCalls,
    connectorWrites,
    webhook,
    freshInstance,
    completeLink,
    startLinking,
    settle,
    clock,
    now,
  };
}

// The webhook answers Telegram 200 before it does the work, so a throw after that has no reply of
// its own. These three are the guard's proof: one speaks when nothing was said, one stays quiet when
// the answer is already delivered, and one proves the flag is per update rather than per chat.

Deno.test("a failure before anything was said gets one sentence in the chat", async () => {
  const harness = makeHarness();
  await harness.store.saveLink({
    telegramUserId: TELEGRAM_USER_ID,
    userId: USER_ID,
    userEmail: "qa@smsm-ai.example",
    telegramUsername: null,
    telegramFirstName: null,
    linkedAt: new Date(harness.now()).toISOString(),
  });
  harness.store.getLink = () => Promise.reject(new Error("the store is down"));

  await harness.webhook(telegramUpdate({ text: "ازيك" }));

  assertEquals(harness.telegram.sent.length, 1, "exactly one message, not zero and not two");
  assertEquals(harness.telegram.sent[0].text, copy.failureLine());
});

Deno.test("a failure after the answer was delivered says nothing more", async () => {
  const harness = makeHarness();
  await harness.store.saveLink({
    telegramUserId: TELEGRAM_USER_ID,
    userId: USER_ID,
    userEmail: "qa@smsm-ai.example",
    telegramUsername: null,
    telegramFirstName: null,
    linkedAt: new Date(harness.now()).toISOString(),
  });
  // The answer lands, then the spoken copy fails: he has his answer, so a second bubble would turn a
  // small failure into a visible one.
  await harness.store.setVoiceMode(CHAT_ID, TELEGRAM_USER_ID, true);
  harness.telegram.sendVoice = () => Promise.reject(new Error("voice send failed"));

  await harness.webhook(telegramUpdate({ text: "ازيك" }));

  const texts = harness.telegram.sent.map((message) => message.text);
  assert(!texts.includes(copy.failureLine()), "the failure line must not follow a delivered answer");
  assertEquals(harness.telegram.sent.length, 1, "only the answer itself");
});

Deno.test("a chat that answered before still hears about a later failure", async () => {
  const harness = makeHarness();
  await harness.store.saveLink({
    telegramUserId: TELEGRAM_USER_ID,
    userId: USER_ID,
    userEmail: "qa@smsm-ai.example",
    telegramUsername: null,
    telegramFirstName: null,
    linkedAt: new Date(harness.now()).toISOString(),
  });

  await harness.webhook(telegramUpdate({ text: "ازيك", updateId: 9001 }));
  assertEquals(harness.telegram.sent.length, 1, "the first turn answers");

  // Same chat, a later update that dies before it says anything. If the flag were per chat rather
  // than per update, this silence would come straight back.
  harness.store.getLink = () => Promise.reject(new Error("the store is down"));
  await harness.webhook(telegramUpdate({ text: "عاملة ايه", updateId: 9002 }));

  assertEquals(harness.telegram.sent.length, 2, "the second turn speaks");
  assertEquals(harness.telegram.sent[1].text, copy.failureLine());
});

Deno.test("without a bot token the endpoint still answers, and says so", async () => {
  const harness = makeHarness({ botToken: null });
  const response = await harness.handler(
    new Request(
      "https://project.supabase.co/functions/v1/telegram-webhook/health",
    ),
  );
  const body = await response.json() as Record<string, unknown>;
  assertEquals(response.status, 200);
  assertEquals(body.configured, false);
  assertIncludes(String(body.reason), "TELEGRAM_BOT_TOKEN");
});

Deno.test("an update with the wrong secret is rejected and nothing runs", async () => {
  const harness = makeHarness();
  const response = await harness.webhook(
    telegramUpdate({ text: "ازيك" }),
    "wrong",
  );
  assertEquals(response.status, 401);
  assertEquals(harness.routerCalls.length, 0);
  assertEquals(harness.telegram.sent.length, 0);
});

Deno.test("secrets are compared exactly, including length", () => {
  assertEquals(secretsMatch("abc123", "abc123"), true);
  assertEquals(secretsMatch("abc123", "abc124"), false);
  assertEquals(secretsMatch("abc123", "abc12"), false);
  assertEquals(secretsMatch("abc123", null), false);
});

Deno.test("/start greets, says what this is in one line, and offers the linking step", async () => {
  const harness = makeHarness();
  await harness.webhook(
    telegramUpdate({ text: "/start", firstName: "Samsam" }),
  );
  const text = harness.telegram.lastText;
  assertIncludes(text, "Samsam");
  assertIncludes(text, "نفس الوكيل، بنفس ذاكرة حسابك");
  assertIncludes(text, "/link");
  assertEquals(harness.routerCalls.length, 0);
});

Deno.test("a stranger's message is refused, never answered as the account holder", async () => {
  const harness = makeHarness();
  await harness.webhook(telegramUpdate({ text: "قولي أسعار الباقات" }));
  assertIncludes(
    harness.telegram.lastText,
    "مش هقدر أرد على الرسالة دي قبل ما أعرف مين حضرتك",
  );
  assertEquals(harness.routerCalls.length, 0);
});

Deno.test("/link says where the code comes from, and the old URL path still works", async () => {
  const harness = makeHarness();
  await harness.webhook(
    telegramUpdate({
      updateId: 9,
      text: "/link",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );
  // The sentence he reads: the site mints a code, he types it here.
  assertIncludes(harness.telegram.lastText, "solina.suly.cloud");
  assertIncludes(harness.telegram.lastText, "اعمل كود");

  // The URL flow is still wired for anyone holding an older link, and it still links.
  const secret = await harness.startLinking();
  assertEquals(secret.length, 64);
  const response = await harness.completeLink(GOOD_TOKEN, secret);
  assertEquals(response.status, 200);
  const body = await response.json() as Record<string, unknown>;
  assertEquals(body.ok, true);
});

Deno.test("the link page is the site's, and the hop carries no secrets from the bot", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  const response = await harness.handler(
    new Request(
      `https://project.supabase.co/functions/v1/telegram-webhook/link?t=${secret}`,
    ),
  );
  // The page itself moved to the site, so the bot answers with the hop and nothing else. The code
  // travels in the query because that is the whole point of the link; the bot's token must not.
  assertEquals(response.status, 302);
  const location = response.headers.get("Location") ?? "";
  assertIncludes(location, "https://solina.suly.cloud/link/");
  assertIncludes(location, `t=${secret}`);
  assertNotIncludes(location, "123:token");
  assertNotIncludes(location, "service-role-key");
  assertEquals(await response.text(), "");
});

Deno.test("a wrong password leaves the link usable", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  const rejected = await harness.completeLink("bad-token", secret);
  assertEquals(rejected.status, 401);
  assertEquals(await harness.store.getLink(TELEGRAM_USER_ID), null);

  const accepted = await harness.completeLink(GOOD_TOKEN, secret);
  assertEquals(accepted.status, 200);
  const link = await harness.store.getLink(TELEGRAM_USER_ID);
  assertEquals(link?.userId, USER_ID);
  assertEquals(link?.userEmail, "qa@smsm-ai.example");
});

Deno.test("a link cannot be used twice", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  assertEquals((await harness.completeLink(GOOD_TOKEN, secret)).status, 200);
  const second = await harness.completeLink(GOOD_TOKEN, secret);
  assertEquals(second.status, 400);
  const body = await second.json() as Record<string, unknown>;
  assertIncludes(String(body.message), "استخدم قبل كده");
});

Deno.test("an expired link is refused with a plain reason", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  harness.clock.value += 16 * 60_000;
  const response = await harness.completeLink(GOOD_TOKEN, secret);
  assertEquals(response.status, 400);
  const body = await response.json() as Record<string, unknown>;
  assertIncludes(String(body.message), "خلص وقته");
});

Deno.test("after linking, a message goes to the real agent as the linked user", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  harness.telegram.sent.length = 0;

  await harness.webhook(
    telegramUpdate({
      updateId: 11,
      text: "لخص لي آخر شغل النهاردة",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );

  assertEquals(harness.routerCalls.length, 1);
  const call = harness.routerCalls[0];
  assertEquals(call.authorization, `Bearer ${GOOD_TOKEN}`);
  assertEquals(call.apikey, "anon-key");
  assertEquals(call.body.execution_mode, "auto");
  assertEquals(
    call.body.stream,
    true,
    "the answer is asked for in pieces so it can be painted as it is written",
  );
  const messages = call.body.messages as { role: string; content: string }[];
  assertEquals(messages.at(-1), {
    role: "user",
    content: "لخص لي آخر شغل النهاردة",
  });
  assertEquals(harness.telegram.lastText, "ده رد الوكيل.");
});

Deno.test("the thread continues: the second message carries the history", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  await harness.webhook(
    telegramUpdate({
      updateId: 20,
      text: "أول سؤال",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );
  await harness.webhook(
    telegramUpdate({
      updateId: 21,
      text: "سؤال تاني",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );

  const second = harness.routerCalls.at(-1)!;
  const messages = second.body.messages as { role: string; content: string }[];
  assertEquals(messages.map((message) => message.content), [
    "أول سؤال",
    "سؤال تاني",
  ]);
  assertEquals(
    second.body.conversation_id,
    harness.routerCalls[0].body.conversation_id,
  );
});

Deno.test("a router failure reads the one sentence, not the server's text", async () => {
  // The reply used to repeat the server's own words. The bot now says the same sentence the app
  // says, whatever the reply text was, and the cause stays in the log.
  const harness = makeHarness({
    router: () =>
      new Response(JSON.stringify({ error: "الخدمة تحت الصيانة حاليًا." }), {
        status: 503,
      }),
  });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  await harness.webhook(
    telegramUpdate({
      updateId: 30,
      text: "أي سؤال",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );
  assertEquals(harness.telegram.lastText, PRESSURE_ANSWER);
});

Deno.test("a code the router names reads the same sentence as the app", async () => {
  const harness = makeHarness({
    router: () =>
      new Response(
        JSON.stringify({
          error: "في ضغط على الخدمة دلوقتي، جرّب تاني بعد شوية.",
          code: "request_in_progress",
        }),
        { status: 409 },
      ),
  });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  await harness.webhook(
    telegramUpdate({
      updateId: 31,
      text: "أي سؤال",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );
  assertEquals(harness.telegram.lastText, OWNED_SENTENCES.request_in_progress);
});

Deno.test("a vanished conversation is replaced instead of failing the message", async () => {
  let attempt = 0;
  const harness = makeHarness({
    router: () => {
      attempt += 1;
      return attempt === 1
        ? new Response(
          JSON.stringify({ error: "Conversation not found or access denied." }),
          { status: 404 },
        )
        : new Response(
          JSON.stringify({
            response: {
              choices: [{ message: { content: "رد بعد المحادثة الجديدة" } }],
            },
          }),
          { status: 200 },
        );
    },
  });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  await harness.webhook(
    telegramUpdate({
      updateId: 40,
      text: "كمّل",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );
  assertEquals(harness.routerCalls.length, 2);
  assertEquals(harness.telegram.lastText, "رد بعد المحادثة الجديدة");
});

Deno.test("/unlink stops the bot answering until it is linked again", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  await harness.webhook(
    telegramUpdate({
      updateId: 50,
      text: "/unlink",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );
  assertIncludes(harness.telegram.lastText, "تم فصل الحساب");

  const before = harness.routerCalls.length;
  await harness.webhook(
    telegramUpdate({
      updateId: 51,
      text: "لسه هناك؟",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );
  assertEquals(harness.routerCalls.length, before);
  assertIncludes(harness.telegram.lastText, "مش هقدر أرد");
});

Deno.test("the same update delivered twice is answered once", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  const update = telegramUpdate({
    updateId: 60,
    text: "رسالة واحدة",
    chatId: CHAT_ID,
    userId: TELEGRAM_USER_ID,
  });
  await harness.webhook(update);
  await harness.webhook(update);
  assertEquals(harness.routerCalls.length, 1);
});

Deno.test("a text document is read and handed to the agent", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  harness.telegram.downloads.set(
    "file-1",
    new TextEncoder().encode("سطر أول\nسطر تاني"),
  );

  await harness.webhook(telegramUpdate({
    updateId: 70,
    chatId: CHAT_ID,
    userId: TELEGRAM_USER_ID,
    document: {
      fileId: "file-1",
      fileName: "notes.md",
      mimeType: "text/markdown",
      fileSize: 200,
    },
  }));

  const messages = harness.routerCalls.at(-1)!.body.messages as {
    role: string;
    content: string;
  }[];
  // The file travels as an envelope, not as text in the prompt: the router takes it out, writes the
  // parts down and sends her a reference plus the one part that answers. What the channel owes the
  // router is the file's text and its name, in a shape the router can find.
  const sent = messages.at(-1)!.content;
  assertIncludes(sent, '<<solina-file name="notes.md">>');
  assertIncludes(sent, "سطر تاني");
  assertIncludes(sent, "<</solina-file>>");
});

Deno.test("a text document is read and answered on the direct path, with the router never asked", async () => {
  const harness = makeHarness({ minimalChatKey: "mk" });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  harness.telegram.downloads.set(
    "file-2",
    new TextEncoder().encode(
      Array.from({ length: 12 }, (_, i) => `سطر رقم ${i + 1} فيه كلام عن الشغل`).join("\n"),
    ),
  );

  await harness.webhook(telegramUpdate({
    updateId: 71,
    chatId: CHAT_ID,
    userId: TELEGRAM_USER_ID,
    document: {
      fileId: "file-2",
      fileName: "notes.md",
      mimeType: "text/markdown",
      fileSize: 200,
    },
  }));

  assertEquals(harness.routerCalls.length, 0);
  // A file turn never asks the classifier: the file is in hand here and nowhere else, and asking a
  // model whether a file needs a tool is how his book went to a path that could not see it.
  assertEquals(harness.classifierBodies.length, 0);
  const messages = harness.minimalChatBodies.at(-1)!.messages as {
    role: string;
    content: unknown;
  }[];
  // The persona opens the one system message; memory and the work-block instruction append after it
  // inside that same message (0007). Equality would forbid both, so the guard is prefix + one system
  // message - the same shape as the memory guard.
  assert(String(messages[0].content).startsWith(MINIMAL_CHAT_PERSONA), "the persona is not the first characters of the system message");
  assertEquals(messages.filter((message) => message.role === "system").length, 1);
  // The notes and the work instruction ride inside the system message now, so the whole body is
  // what the assertions below read rather than the last message alone.
  const sent = JSON.stringify(messages);
  assert(typeof sent === "string", "a file turn sends one string, like the router path reads");
  // A file arriving is not a request to read it: she gets its name, its size and its opening lines.
  assertIncludes(sent, "notes.md");
  // Notes for her, marked as notes: the samples are from across the file and are not for him to read.
  assertIncludes(sent, "مش للعرض");
  assertIncludes(sent, "من الأول");
  assertIncludes(sent, "تحب تلخصه ولا نذاكر منه");
  // Not the file itself.
  assertNotIncludes(sent, "سطر رقم 12 ");
  // A text file has no pages, so the notes do not claim any.
  assertNotIncludes(sent, "صفحة");
  assertNotIncludes(sent, "<<solina-file");
  // And the whole of it is kept under a handle a later job can read.
  assertIncludes(sent, "solina-doc:doc-1");
  assertIncludes(harness.telegram.lastText, "ده ردها المباشر");
  // The thread keeps the file he sent, not the phrase handed to the model.
  assertEquals(await harness.storedUserMessages(), ["[ملف: notes.md]"]);
});

Deno.test("a file with no text in it reaches the model as facts, and she says it herself", async () => {
  // A PDF with a page and no text layer: the shape of a scanned book. Both readers return nothing.
  // Before this, the file's marker was handed to the model as the message and the model answered a
  // file it could not see by telling him the file did not exist.
  const harness = makeHarness({ minimalChatKey: "mk" });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  const scanned = new TextEncoder().encode(
    "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n" +
      "2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
      "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n" +
      "trailer<</Root 1 0 R>>\n%%EOF\n",
  );
  harness.telegram.downloads.set("scan-1", scanned);
  await harness.webhook(telegramUpdate({
    updateId: 84,
    chatId: CHAT_ID,
    userId: TELEGRAM_USER_ID,
    document: {
      fileId: "scan-1",
      fileName: "كتاب إدارة الأعمال.pdf",
      mimeType: "application/pdf",
      fileSize: 400,
    },
  }));

  // It reaches the model, with the facts and never with an empty envelope. No classifier, no router.
  assertEquals(harness.routerCalls.length, 0);
  assertEquals(harness.classifierBodies.length, 0);
  const body = harness.minimalChatBodies.at(-1)!;
  const sent = JSON.stringify(body.messages);
  assertIncludes(sent, "كتاب إدارة الأعمال.pdf");
  assertIncludes(sent, "0 حرف");
  assertNotIncludes(sent, "<<solina-file");
  // And the words he reads are hers, not a sentence of ours.
  assertIncludes(harness.telegram.lastText, "ده ردها المباشر");
  assertNotIncludes(harness.telegram.lastText, "مش قادرة أقرا");
});

Deno.test("a photo is refused in plain words rather than silently dropped", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  const update = telegramUpdate({
    updateId: 80,
    chatId: CHAT_ID,
    userId: TELEGRAM_USER_ID,
  });
  (update.message as Record<string, unknown>).photo = [{
    file_id: "p1",
    file_size: 5000,
  }];
  await harness.webhook(update);
  assertIncludes(harness.telegram.lastText, "مش قادرة أستقبل صور");
  assertEquals(harness.routerCalls.length, 0);
});

Deno.test("a picture he sends reaches the model as the picture, and the router is never asked", async () => {
  const harness = makeHarness({ minimalChatKey: "mk" });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  harness.telegram.downloads.set("p1", new Uint8Array([255, 216, 255, 224]));
  const update = telegramUpdate({
    updateId: 81,
    chatId: CHAT_ID,
    userId: TELEGRAM_USER_ID,
  });
  (update.message as Record<string, unknown>).photo = [{
    file_id: "p1",
    file_size: 5000,
  }];
  await harness.webhook(update);

  // The picture is the question, so it is answered by the direct path and the router never sees it.
  assertEquals(harness.routerCalls.length, 0);
  const body = harness.minimalChatBodies.at(-1)!;
  assertEquals(body.model, MINIMAL_CHAT_MODEL);
  const content = (body.messages as { content: unknown }[]).at(-1)!.content;
  assert(Array.isArray(content), "a picture turn must send content parts");
  const parts = content as { type: string; text?: string; image_url?: { url: string } }[];
  assertEquals(parts[0].type, "text");
  assertEquals(parts[1].type, "image_url");
  assert(
    String(parts[1].image_url?.url).startsWith("data:image/jpeg;base64,"),
    String(parts[1].image_url?.url),
  );
  assertIncludes(harness.telegram.lastText, "ده ردها المباشر");
  // And the thread he reads keeps what he sent, not the phrase handed to the model.
  assertEquals(await harness.storedUserMessages(), ["[صورة]"]);
});

Deno.test("a plain turn on the direct path is the same body it was before pictures moved", async () => {
  const harness = makeHarness({ minimalChatKey: "mk" });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  await harness.webhook(telegramUpdate({
    updateId: 82,
    chatId: CHAT_ID,
    userId: TELEGRAM_USER_ID,
    text: "ازيك",
  }));

  assertEquals(harness.routerCalls.length, 0);
  const body = harness.minimalChatBodies.at(-1)!;
  assertEquals(body.model, MINIMAL_CHAT_MODEL);
  const messages = body.messages as { role: string; content: unknown }[];
  assertEquals(messages[0].role, "system");
  // The persona opens the one system message; memory and the work-block instruction append after it
  // inside that same message (0007). Equality would forbid both, so the guard is prefix + one system
  // message - the same shape as the memory guard.
  assert(String(messages[0].content).startsWith(MINIMAL_CHAT_PERSONA), "the persona is not the first characters of the system message");
  assertEquals(messages.filter((message) => message.role === "system").length, 1);
  // One string, his words, not a parts array: the shape the lane measured.
  assertEquals(typeof messages.at(-1)!.content, "string");
  assertEquals(messages.at(-1)!.content, "ازيك");
  assertEquals(await harness.storedUserMessages(), ["ازيك"]);
});

Deno.test("a picture the provider never saw is said in words, never answered blind", async () => {
  // No provider key, so the direct path cannot look at the picture. The router cannot see one either,
  // and an answer written without looking is the invented description this channel must never send.
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  harness.telegram.downloads.set("p2", new Uint8Array([255, 216, 255, 224]));
  const update = telegramUpdate({
    updateId: 83,
    chatId: CHAT_ID,
    userId: TELEGRAM_USER_ID,
  });
  (update.message as Record<string, unknown>).photo = [{ file_id: "p2", file_size: 5000 }];
  await harness.webhook(update);

  assertEquals(harness.routerCalls.length, 0);
  assertIncludes(harness.telegram.lastText, "مش قادرة أبص على الصورة");
  // And it says nothing about his account: a picture cannot be looked at here, whatever he holds.
  assertNotIncludes(harness.telegram.lastText, "حسابك");
  assertNotIncludes(harness.telegram.lastText, "الرصيد");
});

Deno.test("an oversized file is refused before it is fetched", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  await harness.webhook(telegramUpdate({
    updateId: 90,
    chatId: CHAT_ID,
    userId: TELEGRAM_USER_ID,
    document: {
      fileId: "big",
      fileName: "huge.pdf",
      mimeType: "application/pdf",
      fileSize: 21 * 1024 * 1024,
    },
  }));
  assertIncludes(harness.telegram.lastText, "أكبر من 20 ميجا");
});

Deno.test("/account shows the linked address", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  await harness.webhook(
    telegramUpdate({
      updateId: 95,
      text: "/account",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );
  assertIncludes(harness.telegram.lastText, "qa@smsm-ai.example");
});

Deno.test("one chat's messages never reach another chat's thread", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  await harness.webhook(
    telegramUpdate({
      updateId: 100,
      text: "شات أول",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );

  // A second Telegram account is not linked, so it must be refused outright.
  await harness.webhook(
    telegramUpdate({
      updateId: 101,
      text: "شات تاني",
      chatId: 999002,
      userId: 888002,
    }),
  );
  assertIncludes(harness.telegram.lastText, "مش هقدر أرد");
  assertEquals(harness.routerCalls.length, 1);
});

Deno.test("an account that was never invited cannot link the bot, and the link survives it", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();

  // The account exists: it signed in with Google, and no invite was ever accepted for it.
  harness.store.deniedAdmission.add(USER_ID);
  const refused = await harness.completeLink(GOOD_TOKEN, secret);
  assertEquals(refused.status, 403);
  const body = await refused.json() as Record<string, unknown>;
  assertEquals(body.ok, false);
  assertEquals(body.message, copy.linkPage.notAdmitted());

  // Nothing was written: the chat is still a stranger to the bot, so it cannot answer for him.
  assertEquals(await harness.store.getLink(TELEGRAM_USER_ID), null);

  // And the link was not spent refusing them: the same link works the moment they are admitted.
  harness.store.deniedAdmission.delete(USER_ID);
  const accepted = await harness.completeLink(GOOD_TOKEN, secret);
  assertEquals(accepted.status, 200);
  assertEquals((await harness.store.getLink(TELEGRAM_USER_ID))?.userId, USER_ID);
});

Deno.test("an admission that cannot be read refuses the link instead of admitting it", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  harness.store.admissionError = "profile read failed";

  const response = await harness.completeLink(GOOD_TOKEN, secret);
  assertEquals(response.status, 503);
  const body = await response.json() as Record<string, unknown>;
  assertEquals(body.ok, false);
  assertEquals(body.message, copy.linkPage.admissionUnavailable());
  assertEquals(await harness.store.getLink(TELEGRAM_USER_ID), null);

  // The failure did not spend the link either: the retry after it clears links normally.
  harness.store.admissionError = null;
  const retried = await harness.completeLink(GOOD_TOKEN, secret);
  assertEquals(retried.status, 200);
});

Deno.test("the bot calls itself Solina everywhere a person can see it", async () => {
  const harness = makeHarness();

  await harness.webhook(telegramUpdate({ text: "/start", firstName: "Samsam" }));
  const greeting = harness.telegram.lastText;
  assertIncludes(greeting, "Solina");
  assertNotIncludes(greeting, "smsm-ai");

  // The refusal an unlinked stranger reads carries the same name.
  await harness.webhook(
    telegramUpdate({ updateId: 60, text: "ازيك", chatId: 999001, userId: 888001 }),
  );
  assertNotIncludes(harness.telegram.lastText, "smsm-ai");

  // And so does the hop the link makes: it lands on the site's own address, never on the old name.
  const secret = await harness.startLinking();
  const page = await harness.handler(
    new Request(
      `https://project.supabase.co/functions/v1/telegram-webhook/link?t=${secret}`,
    ),
  );
  const location = page.headers.get("Location") ?? "";
  assertIncludes(location, "solina.suly.cloud");
  assertNotIncludes(location, "smsm-ai");
});

function streamedRouter(frames: Record<string, unknown>[]): Response {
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

Deno.test("the answer is painted while it is written, then replaced by all of it", async () => {
  const harness = makeHarness({
    router: () =>
      streamedRouter([
        { chunk: "تمام يا Admin، أنا هنا ومستنياك" },
        { chunk: " تقولي محتاج إيه." },
        { done: true, model: "gpt-6-luna" },
      ]),
  });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  harness.telegram.sent.length = 0;
  harness.telegram.edits.length = 0;

  await harness.webhook(
    telegramUpdate({
      updateId: 21,
      // Not a greeting: a greeting is answered with a greeting now, and this test is about the paint.
      text: "قوليلي إيه اللي ناقص في المشروع",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );

  const first = harness.telegram.sent[0];
  assert(first, "the first piece is sent before the answer finishes");
  assertEquals(first.text, "تمام يا Admin، أنا هنا ومستنياك");
  const lastEdit = harness.telegram.edits.at(-1);
  assert(lastEdit, "the painted message is replaced by the whole answer");
  assertEquals(
    lastEdit!.text,
    "تمام يا Admin، أنا هنا ومستنياك تقولي محتاج إيه.",
  );
});

Deno.test("a task line from the router never appears in the chat", async () => {
  const harness = makeHarness({
    router: () =>
      streamedRouter([
        { task: "تجهيز الرد", status: "running" },
        { chunk: "حاضر يا Admin." },
        { done: true },
      ]),
  });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  harness.telegram.sent.length = 0;

  await harness.webhook(
    telegramUpdate({
      updateId: 22,
      text: "قول حاضر",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );

  const said = harness.telegram.sent.map((message) => message.text).join("\n");
  assertIncludes(said, "حاضر يا Admin.");
  assertNotIncludes(said, "تجهيز الرد");
});

Deno.test("a voice request is answered, and the answer is also spoken", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  harness.telegram.sent.length = 0;

  await harness.webhook(
    telegramUpdate({
      updateId: 41,
      text: "ابعتيلي صوت",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );

  assertEquals(harness.routerCalls.length, 1);
  assertEquals(
    harness.telegram.lastText,
    "ده رد الوكيل.",
    "the words are the same words a typed answer gets",
  );
  assertEquals(
    harness.telegram.voices.length,
    1,
    "one recording goes out after the answer",
  );
  assertEquals(harness.telegram.voices[0].mime, "audio/mpeg");
  assert(
    harness.telegram.voices[0].bytes > 0,
    "the recording has audio in it, not an empty file",
  );
});

Deno.test("a voice request never reaches the tool router as a task", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  harness.telegram.sent.length = 0;

  await harness.webhook(
    telegramUpdate({
      updateId: 43,
      text: "ابعتيلي صوت",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );

  assertEquals(
    harness.routerCalls[0].body.execution_mode,
    "chat",
    "the words ask for a recording, so the turn is answered on the chat path",
  );
  assertEquals(harness.telegram.voices.length, 1);
});

Deno.test("an ordinary message still lets the router decide", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  await harness.webhook(
    telegramUpdate({
      updateId: 44,
      text: "ابعت إيميل لسامي",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );

  assertEquals(harness.routerCalls[0].body.execution_mode, "auto");
});

Deno.test("a failure sentence is never spoken out loud", async () => {
  const harness = makeHarness({
    router: () =>
      new Response(
        JSON.stringify({
          response: {
            choices: [{ message: { role: "assistant", content: NO_TOOL_WORDS } }],
          },
        }),
        { status: 200 },
      ),
  });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  harness.telegram.sent.length = 0;

  await harness.webhook(
    telegramUpdate({
      updateId: 45,
      text: "ابعتيلي صوت",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );

  assertEquals(harness.telegram.lastText, NO_TOOL_WORDS, "he still reads it");
  assertEquals(
    harness.telegram.voices.length,
    0,
    "and no recording is made of a failure",
  );
});
Deno.test("an ordinary message is not spoken", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  harness.telegram.sent.length = 0;

  await harness.webhook(
    telegramUpdate({
      updateId: 42,
      // Not a greeting: a greeting is answered with a greeting now, and this test is about voice.
      text: "قوليلي إيه اللي ناقص في المشروع",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );

  assertEquals(harness.telegram.lastText, "ده رد الوكيل.");
  assertEquals(
    harness.telegram.voices.length,
    0,
    "nothing is spoken unless he asks for a voice",
  );
});
function brokenStreamedRouter(chunk: string): Response {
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

Deno.test("a stream that dies mid-answer leaves the partial and says it failed", async () => {
  const harness = makeHarness({
    router: () => brokenStreamedRouter("تمام يا Admin، أنا هنا ومستنياك تقولي"),
  });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  harness.telegram.sent.length = 0;
  harness.telegram.edits.length = 0;

  await harness.webhook(
    telegramUpdate({
      updateId: 91,
      text: "ازيك",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );

  const lastEdit = harness.telegram.edits.at(-1);
  assert(lastEdit, "the painted message is edited, not abandoned");
  assertIncludes(lastEdit!.text, "تمام يا Admin، أنا هنا ومستنياك تقولي");
  assertIncludes(lastEdit!.text, copy.failure.network());
  assert(
    lastEdit!.text.trim() !== "تمام يا Admin، أنا هنا ومستنياك تقولي",
    "half an answer is never left looking finished",
  );
});

Deno.test("a failure the model wrote itself never reaches him, and is never spoken", async () => {
  // The exact sentence he read at 18:49. No constant produced it; the model did, in its own words.
  const MODEL_FAILURE =
    "مش هقول اني عملت حاجة وانا ما نفذتش ولا أداة، الطلب ده محتاج أداة والأدوات المتاحة ما نفذتش أي خطوة عالية عليه دلوقتي، جربي تبعتيه تاني أو قولي لو تحبي نعمله بطريقة تانية.";
  const harness = makeHarness({
    router: () =>
      new Response(
        JSON.stringify({
          response: {
            choices: [{ message: { role: "assistant", content: MODEL_FAILURE } }],
          },
        }),
        { status: 200 },
      ),
  });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  harness.telegram.sent.length = 0;

  await harness.webhook(
    telegramUpdate({
      updateId: 46,
      text: "ابعتيلي صوت ي حبي",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );

  const read = harness.telegram.sent.map((message) => message.text).join("\n");
  assert(!read.includes("أداة"), "he never reads our machinery");
  assertIncludes(read, "ما اتنفذش");
  assertEquals(
    harness.telegram.voices.length,
    0,
    "and no recording is made of it",
  );
});
const FILE_KEY = `${USER_ID}/skills/chat/abc/خطة.docx`;
const FILE_ANSWER =
  `الملف جاهز: خطة.docx\n[خطة.docx](solina-file:${encodeURIComponent(FILE_KEY)})`;

Deno.test("a Word file the agent built arrives as a document, with no reference left behind", async () => {
  const harness = makeHarness({ answer: FILE_ANSWER });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  harness.telegram.sent.length = 0;

  await harness.webhook(
    telegramUpdate({
      updateId: 91,
      text: "ممكن تعمل لي مستند وورد فيه خطة العمل",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );

  const document = harness.telegram.documents.at(-1);
  assertEquals(document?.filename, "خطة.docx");
  assertEquals(document?.byteLength, 4);
  // The key comes from the answer the router produced, never rebuilt from the name.
  assert(
    harness.otherCalls.some((url) =>
      url.includes(`/storage/v1/object/suly-media/${USER_ID}/skills/chat/abc/`)
    ),
    `the object key must come from the answer: ${harness.otherCalls.join(",")}`,
  );
  const text = harness.telegram.sent.at(-1)?.text ?? "";
  assertNotIncludes(text, "solina-file:", "the dead reference stayed in the text");
  assertIncludes(text, "خطة.docx");
});

Deno.test("a file that is not there says so, and never looks like success", async () => {
  // The failure he actually met: the reference resolves to an object that does not exist. The person
  // must be told the file could not be sent, and must not receive a message that reads as success.
  const harness = makeHarness({ answer: FILE_ANSWER, storage: null });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  harness.telegram.sent.length = 0;

  await harness.webhook(
    telegramUpdate({
      updateId: 92,
      text: "ممكن تعمل لي مستند وورد فيه خطة العمل",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );

  assertEquals(harness.telegram.documents.length, 0, "nothing to send means nothing is sent");
  const text = harness.telegram.sent.at(-1)?.text ?? "";
  assertNotIncludes(text, "solina-file:", "the dead reference stayed in the text");
  assertIncludes(text, "مش قدرت أبعته", "the person must be told the file could not be sent");
});

Deno.test("a reference to another account's file is refused, not fetched", async () => {
  const victim = "user-2/skills/skills/u2/secret.pdf";
  const harness = makeHarness({
    answer: `[secret.pdf](solina-file:${encodeURIComponent(victim)})`,
  });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  harness.telegram.sent.length = 0;
  harness.otherCalls.length = 0;

  await harness.webhook(
    telegramUpdate({
      updateId: 93,
      text: "هات الملف ده",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );

  assertEquals(harness.telegram.documents.length, 0, "another account's file must not be sent");
  assert(
    !harness.otherCalls.some((url) => url.includes("/storage/v1/object/")),
    `nothing outside the owner's prefix may be fetched: ${harness.otherCalls.join(",")}`,
  );
  const text = harness.telegram.sent.at(-1)?.text ?? "";
  assertNotIncludes(text, "solina-file:", "the reference must not be left in the text");
});

Deno.test("the streamed answer still delivers its file when the painted text is replaced", async () => {
  // The final text goes out as an edit of the message that was already painted, not as a new
  // send. That branch is where the file was dropped before, so it needs its own proof.
  const ref = `[خطة.docx](solina-file:${encodeURIComponent(FILE_KEY)})`;
  const harness = makeHarness({
    router: () =>
      streamedRouter([
        { chunk: "ثانية واحدة بجهز الملف." },
        { chunk: `\n\n${ref}` },
        { done: true, model: "gpt-6-luna" },
      ]),
  });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  harness.telegram.sent.length = 0;
  harness.telegram.edits.length = 0;
  harness.telegram.documents.length = 0;

  await harness.webhook(
    telegramUpdate({
      updateId: 94,
      text: "ابعتلي خطة المذاكرة",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );

  assertEquals(harness.telegram.documents.length, 1, "the file must be sent on the edit path too");
  assert(harness.telegram.edits.length > 0, "the final text must still replace the painted one");
  const visible = harness.telegram.edits.at(-1)?.text ?? "";
  assertNotIncludes(visible, "solina-file:", "no reference marker in what the person reads");
});

// ---------------------------------------------------------------------------
// A stopped connected-app write, on the only surface he has
// ---------------------------------------------------------------------------

const APPROVAL_ID = "11111111-2222-4333-8444-555555555555";
const APPROVED_TURN_ID = "99999999-8888-4777-8666-555555555555";
const APPROVED_TEXT = "ابعت إيميل لسارة بعرض السعر";

function approvalRow(harness: { store: { connectorApprovals: Map<string, unknown> }; now: () => number }, overrides: Record<string, unknown> = {}) {
  const row = {
    requestId: APPROVAL_ID,
    userMessageId: APPROVED_TURN_ID,
    userId: USER_ID,
    createdAt: new Date(harness.now()).toISOString(),
    tool: "connected_app.write",
    originalText: APPROVED_TEXT,
    preview: null,
    payload: { to: "sara@example.com", subject: "عرض سعر" },
    objectRef: "object-ref-1",
    ...overrides,
  };
  harness.store.connectorApprovals.set(APPROVAL_ID, row);
  return row;
}

function callbackUpdate(data: string) {
  return {
    update_id: 900,
    callback_query: {
      id: "cb-1",
      from: { id: TELEGRAM_USER_ID, is_bot: false, first_name: "Samsam" },
      message: {
        message_id: 777,
        date: Math.floor(Date.now() / 1000),
        chat: { id: CHAT_ID, type: "private" },
      },
      data,
    },
  };
}

Deno.test("a stopped write arrives as a card that says what will happen, and runs nothing", async () => {
  const harness = makeHarness({
    router: () => new Response(JSON.stringify({
      response: { choices: [{ message: { content: "محتاج موافقتك قبل ما أبعت." } }] },
      approval: {
        tool: "connected_app.write",
        preview: { toolkit: "gmail", to: "sara@example.com", subject: "عرض سعر" },
        request_id: APPROVAL_ID,
        original_text: APPROVED_TEXT,
      },
    }), { status: 200 }),
  });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  await harness.webhook(telegramUpdate({ text: APPROVED_TEXT, updateId: 401 }));
  const card = harness.telegram.sent.at(-1)!;
  assertIncludes(card.text, "محتاج موافقتك قبل ما أبعت.");
  assertIncludes(card.text, "هيتعمل إيميل لـ sara@example.com بعنوان «عرض سعر»");
  assertIncludes(card.text, "لسه ما اتنفّذش حاجة");
  assertEquals(card.buttons.length, 2);
  assertEquals(card.buttons[0].callbackData, `cap:yes:${APPROVAL_ID}`);
  assertEquals(card.buttons[1].callbackData, `cap:no:${APPROVAL_ID}`);
  assertEquals(harness.routerCalls.length, 1, "nothing was written by the card itself");
});

Deno.test("pressing موافق runs the card's own payload and never re-enters the model", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  const row = approvalRow(harness);
  await harness.webhook(callbackUpdate(`cap:yes:${APPROVAL_ID}`));
  assertEquals(harness.routerCalls.length, 0, "the press went back to the model");
  assertEquals(harness.connectorWrites.length, 1, "the press did not reach the approved-write executor");
  const write = harness.connectorWrites[0];
  assertEquals(write.userId, USER_ID, "the write ran for the wrong account");
  assertEquals(write.row.requestId, APPROVAL_ID, "the write was not the card that was pressed");
  assertEquals(write.row.payload, row.payload, "the payload that ran was not the one the card showed");
});

Deno.test("the card says done only when the write names the tool it executed", async () => {
  const harness = makeHarness({
    connectorWrite: async () => ({ ok: true, result: { toolSlug: "GMAIL_SEND_MESSAGE" } }),
  });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  approvalRow(harness);
  await harness.webhook(callbackUpdate(`cap:yes:${APPROVAL_ID}`));
  assertEquals(harness.telegram.edits.at(-1)?.text, CONNECTOR_DONE_WORDS);
});

Deno.test("a write that could not run is not stamped as done", async () => {
  const harness = makeHarness({
    connectorWrite: async () => ({ ok: true, result: { unavailable: "not_connected" } }),
  });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  approvalRow(harness);
  await harness.webhook(callbackUpdate(`cap:yes:${APPROVAL_ID}`));
  const claimed = harness.telegram.edits.filter((edit) => edit.text.includes("اتنفّذ"));
  assertEquals(claimed.length, 0, `the card claimed it ran: ${JSON.stringify(claimed)}`);
  assertEquals(harness.telegram.edits.at(-1)?.text, CONNECTOR_NOT_RUN_WORDS);
});

Deno.test("a refused claim says the card was already used, in words, and claims nothing ran", async () => {
  const harness = makeHarness({
    connectorWrite: async () => ({ ok: false, reason: "already_decided", words: APPROVED_WRITE_WORDS.already_decided }),
  });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  approvalRow(harness);
  await harness.webhook(callbackUpdate(`cap:yes:${APPROVAL_ID}`));
  const claimed = harness.telegram.edits.filter((edit) => edit.text.includes("اتنفّذ"));
  assertEquals(claimed.length, 0, `the card claimed it ran after a refused claim: ${JSON.stringify(claimed)}`);
  assertEquals(harness.telegram.edits.at(-1)?.text, APPROVED_WRITE_WORDS.already_decided);
});

Deno.test("pressing لأ writes nothing at all", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  approvalRow(harness);
  await harness.webhook(callbackUpdate(`cap:no:${APPROVAL_ID}`));
  assertEquals(harness.routerCalls.length, 0, "no write, no model call");
  assertIncludes(harness.telegram.edits.at(-1)?.text ?? harness.telegram.lastText, "مش هينفّذ حاجة");
});

Deno.test("an approval that belongs to another account is not his to press", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  approvalRow(harness, { userId: "someone-else" });
  await harness.webhook(callbackUpdate(`cap:yes:${APPROVAL_ID}`));
  assertEquals(harness.routerCalls.length, 0);
  assertIncludes(harness.telegram.lastText, "الطلب ده قديم");
});

Deno.test("an approval older than fifteen minutes is refused", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  approvalRow(harness, { createdAt: new Date(harness.now() - 16 * 60 * 1000).toISOString() });
  await harness.webhook(callbackUpdate(`cap:yes:${APPROVAL_ID}`));
  assertEquals(harness.routerCalls.length, 0);
  assertIncludes(harness.telegram.edits.at(-1)?.text ?? harness.telegram.lastText, "الطلب ده قديم");
});

Deno.test("a typed موافق answers the newest waiting approval", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  approvalRow(harness);
  await harness.webhook(telegramUpdate({ text: "موافق", updateId: 402 }));
  assertEquals(harness.routerCalls.length, 0, "a typed yes went back to the model");
  assertEquals(harness.connectorWrites.length, 1, "a typed yes did not run the approved write");
  assertEquals(harness.connectorWrites[0].row.requestId, APPROVAL_ID);
});

Deno.test("«موافق» with nothing waiting is ordinary conversation", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  await harness.webhook(telegramUpdate({ text: "موافق", updateId: 403 }));
  const call = harness.routerCalls.at(-1)!;
  assertEquals(call.body.connector_approval_request_id, undefined);
});

// ---------------------------------------------------------------------------
// A message a background job finished
// ---------------------------------------------------------------------------

function deliverRequest(body: Record<string, unknown>, token: string) {
  return new Request("https://project.supabase.co/functions/v1/telegram-webhook/deliver", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

Deno.test("a job's report is delivered into the same chat and stored in the same thread", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  const link = (await harness.store.getLink(TELEGRAM_USER_ID))!;
  const response = await harness.handler(deliverRequest({
    chat_id: CHAT_ID,
    telegram_user_id: TELEGRAM_USER_ID,
    user_id: link.userId,
    conversation_id: "3f0a1e2c-1111-4222-8333-444455556666",
    text: "خلصت. المستودع فيه ٣ مشاكل: …",
  }, "service-role-key"));
  assertEquals(response.status, 200);
  assertIncludes(harness.telegram.lastText, "خلصت. المستودع فيه");
  assertEquals(harness.store.deliveredMessages.at(-1)?.conversationId, "3f0a1e2c-1111-4222-8333-444455556666");
});

Deno.test("a delivery without our service token is refused and sends nothing", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  const before = harness.telegram.sent.length;
  const response = await harness.handler(deliverRequest({
    chat_id: CHAT_ID,
    telegram_user_id: TELEGRAM_USER_ID,
    user_id: USER_ID,
    text: "تقرير",
  }, "not-our-key"));
  assertEquals(response.status, 401);
  assertEquals(harness.telegram.sent.length, before);
});

Deno.test("a delivery into someone else's chat is refused", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  const before = harness.telegram.sent.length;
  const response = await harness.handler(deliverRequest({
    chat_id: CHAT_ID,
    telegram_user_id: TELEGRAM_USER_ID,
    user_id: "another-account",
    text: "تقرير",
  }, "service-role-key"));
  assertEquals(response.status, 403);
  assertEquals(harness.telegram.sent.length, before);
});


// ---------------------------------------------------------------------------
// Voice mode
// ---------------------------------------------------------------------------

const RECORDING_FILE = "voice-file-1";
const TRANSCRIPT = "أنا زهقان من الشغل النهاردة وعايز أفضفض";

/** A recording as Telegram sends it: the bytes are fetched, then heard. */
async function sendRecording(
  harness: ReturnType<typeof makeHarness>,
  options: { updateId?: number; text?: string } = {},
): Promise<void> {
  harness.telegram.downloads.set(
    RECORDING_FILE,
    new Uint8Array([79, 103, 103, 83, 1, 2, 3]),
  );
  await harness.webhook(
    telegramUpdate({
      updateId: options.updateId ?? 90,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      ...(options.text !== undefined ? { text: options.text } : {}),
      voice: { fileId: RECORDING_FILE },
    }),
  );
}

async function linkedHarness(
  options: Parameters<typeof makeHarness>[0] = {},
): Promise<ReturnType<typeof makeHarness>> {
  const harness = makeHarness(options);
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  harness.telegram.sent.length = 0;
  return harness;
}

Deno.test("a recording is heard and answered in words, and the mode stays off", async () => {
  const harness = await linkedHarness();

  await sendRecording(harness);

  assertEquals(harness.routerCalls.length, 1, "the words reach the agent");
  const messages = harness.routerCalls[0].body.messages as {
    role: string;
    content: string;
  }[];
  const spoken = messages.at(-1)?.content ?? "";
  assertIncludes(spoken, TRANSCRIPT, "the agent is given what he said");
  assertIncludes(spoken, "[رسالة صوتية", "and that it came as a recording");
  // A recording is not a request for a recording. Sending one used to switch the mode on and keep it
  // on, so one voice note in the morning meant every answer after it arrived spoken. 15 Dec.
  assertEquals(
    harness.routerCalls[0].body.voice_turn,
    undefined,
    "the router is not told the turn is spoken",
  );
  assertEquals(harness.telegram.voices.length, 0, "no recording comes back from a recording");
  const said = harness.telegram.sent.map((message) => message.text).join("\n");
  assertNotIncludes(said, copy.voiceMode.started(), "nothing is announced");
  assertIncludes(said, "ده رد الوكيل.", "the answer is there to read");
  assertEquals(await harness.store.getVoiceMode(CHAT_ID), false, "the mode is not switched on");
  const stored = await harness.storedUserMessages();
  assertEquals(stored.at(-1), TRANSCRIPT, "the thread keeps his words, not our marker");
});

Deno.test("in the mode a typed message is answered by voice too", async () => {
  const harness = await linkedHarness();

  await harness.webhook(
    telegramUpdate({
      updateId: 91,
      text: "/voice on",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );
  assertEquals(harness.telegram.lastText, copy.voiceMode.on());
  assertEquals(harness.routerCalls.length, 0, "the switch costs no model call");
  harness.telegram.sent.length = 0;

  await harness.webhook(
    telegramUpdate({
      updateId: 92,
      text: "ازيك النهاردة",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );

  assertEquals(harness.routerCalls.length, 1);
  assertEquals(harness.routerCalls[0].body.voice_turn, true);
  assertEquals(harness.telegram.voices.length, 1, "a typed turn is spoken in the mode");
});

Deno.test("/voice off keeps typing silent, and a recording does not switch the mode back on", async () => {
  const harness = await linkedHarness();
  await harness.webhook(
    telegramUpdate({ updateId: 93, text: "/voice on", chatId: CHAT_ID, userId: TELEGRAM_USER_ID }),
  );
  await harness.webhook(
    telegramUpdate({ updateId: 94, text: "/voice off", chatId: CHAT_ID, userId: TELEGRAM_USER_ID }),
  );
  assertEquals(harness.telegram.lastText, copy.voiceMode.off());
  harness.telegram.sent.length = 0;

  await harness.webhook(
    telegramUpdate({ updateId: 95, text: "قوللي حاجة", chatId: CHAT_ID, userId: TELEGRAM_USER_ID }),
  );
  assertEquals(harness.telegram.voices.length, 0, "no recording when the mode is off");
  assertEquals(harness.routerCalls[0].body.voice_turn, undefined);

  await sendRecording(harness, { updateId: 96 });
  assertEquals(harness.telegram.voices.length, 0, "a recording does not speak by itself");
  assertEquals(await harness.store.getVoiceMode(CHAT_ID), false, "and does not switch the mode on");
});

Deno.test("«وضع الصوت» switches the mode, and a remark about it reaches the model", async () => {
  const harness = await linkedHarness();

  await harness.webhook(
    telegramUpdate({ updateId: 97, text: "وضع الصوت", chatId: CHAT_ID, userId: TELEGRAM_USER_ID }),
  );
  assertEquals(harness.telegram.lastText, copy.voiceMode.on());
  assertEquals(harness.routerCalls.length, 0);
  assertEquals(await harness.store.getVoiceMode(CHAT_ID), true);

  // A fresh chat, so the remark is tested with the mode off.
  const other = await linkedHarness();
  await other.webhook(
    telegramUpdate({ updateId: 98, text: "وضع الصوت وحش", chatId: CHAT_ID, userId: TELEGRAM_USER_ID }),
  );
  assertEquals(other.routerCalls.length, 1, "a complaint is a message to answer");
  assertEquals(await other.store.getVoiceMode(CHAT_ID), false, "and it switches nothing");
});

Deno.test("/voice reports the state and changes nothing", async () => {
  const harness = await linkedHarness();

  await harness.webhook(
    telegramUpdate({ updateId: 99, text: "/voice", chatId: CHAT_ID, userId: TELEGRAM_USER_ID }),
  );
  assertEquals(harness.telegram.lastText, copy.voiceMode.status(false));
  assertEquals(harness.routerCalls.length, 0);
  assertEquals(await harness.store.getVoiceMode(CHAT_ID), false);
});

Deno.test("a recording that cannot be heard switches nothing and says one sentence", async () => {
  const harness = await linkedHarness({ transcriptionFails: true });

  await sendRecording(harness, { updateId: 100 });

  assertEquals(harness.routerCalls.length, 0, "nothing empty is sent to the agent");
  assertEquals(harness.telegram.voices.length, 0);
  assertEquals(await harness.store.getVoiceMode(CHAT_ID), false, "the mode is not switched by a failure");
  const said = harness.telegram.sent.map((message) => message.text).join("\n");
  assertNotIncludes(said, copy.voiceMode.started());
  assert(said.trim().length > 0, "he is told, in one sentence, that it was not heard");
});

Deno.test("a mode that could not be written says so instead of pretending", async () => {
  const harness = await linkedHarness({ voiceModeFails: true });

  await harness.webhook(
    telegramUpdate({ updateId: 101, text: "/voice on", chatId: CHAT_ID, userId: TELEGRAM_USER_ID }),
  );

  assertEquals(harness.telegram.lastText, copy.voiceMode.failed());
  assertEquals(await harness.store.getVoiceMode(CHAT_ID), false);
});

Deno.test("a recording answers in words even when the store is unhappy, and announces nothing", async () => {
  const harness = await linkedHarness({ voiceModeFails: true });

  await sendRecording(harness, { updateId: 105 });

  const said = harness.telegram.sent.map((message) => message.text).join("\n");
  assertNotIncludes(said, copy.voiceMode.started(), "nothing is announced");
  assertEquals(harness.telegram.voices.length, 0, "and nothing is spoken");
  assertIncludes(said, "ده رد الوكيل.", "the answer arrives as words");
});

Deno.test("the mode survives a new conversation: it belongs to the chat, not the thread", async () => {
  const harness = await linkedHarness();
  await harness.webhook(
    telegramUpdate({ updateId: 102, text: "/voice on", chatId: CHAT_ID, userId: TELEGRAM_USER_ID }),
  );
  await harness.webhook(
    telegramUpdate({ updateId: 103, text: "/new", chatId: CHAT_ID, userId: TELEGRAM_USER_ID }),
  );
  harness.telegram.sent.length = 0;

  await harness.webhook(
    telegramUpdate({ updateId: 104, text: "يلا نكمل", chatId: CHAT_ID, userId: TELEGRAM_USER_ID }),
  );

  assertEquals(harness.telegram.voices.length, 1, "still spoken after /new");
});

Deno.test("no mode announcement follows a recording", async () => {
  const harness = await linkedHarness();

  await sendRecording(harness);

  const texts = harness.telegram.sent.map((message) => message.text);
  const modeAt = texts.findIndex((text) => text.includes(copy.voiceMode.started()));
  assertEquals(modeAt, -1, `no announcement is sent: ${JSON.stringify(texts)}`);
  assert(texts.some((text) => text.includes("ده رد الوكيل.")), "and the answer is sent");
});

// The prompt path is a setting on the account, read per turn. Three things have to hold before it
// can be switched on for anyone: an account with no setting runs the current path unchanged, an
// account that is switched on says so on the request, and a read that fails still answers the turn.

Deno.test("an account with no prompt setting sends the request it always sent", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);

  await harness.webhook(
    telegramUpdate({ updateId: 201, text: "إيه الأخبار", chatId: CHAT_ID, userId: TELEGRAM_USER_ID }),
  );

  assertEquals(harness.routerCalls.length, 1);
  assertEquals(
    "prompt_mode" in harness.routerCalls[0].body,
    false,
    "the current path is the absence of the field, not a value that has to be recognised",
  );
  assertEquals(harness.telegram.lastText, "ده رد الوكيل.");
});

Deno.test("a switched-on account carries prompt_mode on the request", async () => {
  const harness = makeHarness({ promptMode: "pruned" });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);

  await harness.webhook(
    telegramUpdate({ updateId: 202, text: "إيه الأخبار", chatId: CHAT_ID, userId: TELEGRAM_USER_ID }),
  );

  assertEquals(harness.routerCalls.length, 1);
  assertEquals(harness.routerCalls[0].body.prompt_mode, "pruned");
  assertEquals(harness.telegram.lastText, "ده رد الوكيل.");
});

Deno.test("a prompt setting that cannot be read takes the current path and still answers", async () => {
  const harness = makeHarness({ promptModeFails: true });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);

  await harness.webhook(
    telegramUpdate({ updateId: 203, text: "إيه الأخبار", chatId: CHAT_ID, userId: TELEGRAM_USER_ID }),
  );

  assertEquals(harness.routerCalls.length, 1);
  assertEquals(
    "prompt_mode" in harness.routerCalls[0].body,
    false,
    "a failed read is the current path, never a broken turn",
  );
  assertEquals(harness.telegram.lastText, "ده رد الوكيل.");
});

Deno.test("a greeting is answered with a greeting, never with a brief", async () => {
  // His own words at 15:42, and the answer he got: a greeting turned into «إيه اللي تحب نشتغل عليه».
  const harness = makeHarness({
    answer: "مسا الفل، إيه اللي تحب نشتغل عليه النهاردة؟",
  });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  harness.telegram.sent.length = 0;

  await harness.webhook(
    telegramUpdate({ updateId: 95, text: "مسا الفل ي حبي", chatId: CHAT_ID, userId: TELEGRAM_USER_ID }),
  );

  const said = harness.telegram.sent.at(-1)?.text ?? "";
  assertEquals(/نشتغل على/.test(said), false, `a brief came back: ${said}`);
  assert(said.includes("حبي"), `the endearment is answered: ${said}`);
});

// ---------------------------------------------------------------------------
// Speaking twice, and speaking without being asked
// ---------------------------------------------------------------------------

Deno.test("the same delivery twice reaches him once", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  const link = (await harness.store.getLink(TELEGRAM_USER_ID))!;
  const body = {
    chat_id: CHAT_ID,
    telegram_user_id: TELEGRAM_USER_ID,
    user_id: link.userId,
    conversation_id: "3f0a1e2c-1111-4222-8333-444455556666",
    text: "أنا سولينا، مساعدتك الشخصية وصاحبتك.",
    delivery_id: "delivery-1",
    job_id: "job-1",
  };
  const before = harness.telegram.sent.length;
  const first = await harness.handler(deliverRequest(body, "service-role-key"));
  const second = await harness.handler(deliverRequest(body, "service-role-key"));

  assertEquals(first.status, 200);
  assertEquals(second.status, 200);
  // On 15 Dec at 18:29 the same words went to him thirteen minutes after the first time, with no
  // message from him in between, because this door had no key at all.
  assertEquals(harness.telegram.sent.length - before, 1, "the same delivery was sent twice");
  assertIncludes(JSON.stringify(await second.json()), "duplicate");
  assertEquals(harness.store.deliveredMessages.length, 1, "the repeat wrote a second row");
  // The row says what delivered it, so a delivery is never mistaken for a turn again.
  assertEquals(harness.store.deliveredMessages[0].deliveryId, "delivery-1");
  assertEquals(harness.store.deliveredMessages[0].jobId, "job-1");
});

Deno.test("a caller that sends no delivery id is still deduped on its text", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  const link = (await harness.store.getLink(TELEGRAM_USER_ID))!;
  const body = {
    chat_id: CHAT_ID,
    telegram_user_id: TELEGRAM_USER_ID,
    user_id: link.userId,
    conversation_id: "3f0a1e2c-1111-4222-8333-444455556666",
    text: "نفس الكلام بالحرف",
  };
  const before = harness.telegram.sent.length;
  await harness.handler(deliverRequest(body, "service-role-key"));
  await harness.handler(deliverRequest(body, "service-role-key"));
  assertEquals(harness.telegram.sent.length - before, 1, "an id-less repeat was sent twice");
});

Deno.test("a redelivered update is answered once, even by a fresh instance", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  const update = telegramUpdate({ text: "ازيك", updateId: 9101 });
  await harness.webhook(update);
  const callsAfterFirst = harness.routerCalls.length;
  const sentAfterFirst = harness.telegram.sent.length;
  assertEquals(callsAfterFirst > 0, true, "the first delivery did not answer");

  // The same update again, on an instance that has seen nothing: the Set in the handler is empty,
  // and only the durable claim can tell this one that the turn already ran.
  const second = harness.freshInstance();
  await second(update);

  assertEquals(harness.routerCalls.length, callsAfterFirst, "a redelivery asked the model again");
  assertEquals(harness.telegram.sent.length, sentAfterFirst, "a redelivery spoke again");
});

Deno.test("a file, then «لخصه»: the job opens on the direct path, and the classifier is never asked", async () => {
  const harness = makeHarness({ minimalChatKey: "mk" });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  harness.telegram.downloads.set(
    "file-2",
    new TextEncoder().encode(
      Array.from({ length: 12 }, (_, i) => `سطر رقم ${i + 1} فيه كلام عن الإدارة والتكلفة`).join("\n"),
    ),
  );

  // The file arrives. The channel keeps it, with its conversation and its Telegram file id.
  await harness.webhook(telegramUpdate({
    updateId: 85,
    chatId: CHAT_ID,
    userId: TELEGRAM_USER_ID,
    document: { fileId: "file-2", fileName: "notes.md", mimeType: "text/markdown", fileSize: 400 },
  }));
  assertEquals(harness.keptDocuments.length, 1);
  assertEquals(harness.keptDocuments[0].telegram_file_id, "file-2");
  assert(typeof harness.keptDocuments[0].conversation_id === "string", "the conversation is kept with the file");
  // Her offer is what the next turn is measured against, so the harness keeps what she said.
  assertIncludes(harness.telegram.lastText, "ده ردها المباشر");
  const before = harness.classifierBodies.length;

  // He takes the offer.
  await harness.webhook(telegramUpdate({
    updateId: 86,
    chatId: CHAT_ID,
    userId: TELEGRAM_USER_ID,
    text: "لخصه",
  }));

  // The job opened, once, for the document that was kept, with the file id the worker needs.
  assertEquals(harness.queuedJobs.length, 1);
  const job = harness.queuedJobs[0];
  assertEquals(job.job_type, "document_summary");
  const payload = job.payload as Record<string, unknown>;
  assertEquals(payload.document_id, "doc-1");
  assertEquals(payload.file_id, "file-2");
  assertEquals(job.idempotency_key, "document_summary:doc-1");
  // And the routing question was not asked at all: the offer was read first, because a file in the
  // conversation is not a word the classifier can see.
  assertEquals(harness.classifierBodies.length - before, 1, "one four-token question: the acceptance");
  const asked = String((harness.classifierBodies.at(-1)!.messages as { content: string }[])[0].content);
  assert(asked.includes("موافقة على العرض"), asked);
  // The turn was answered on the direct path. She is NOT told to announce the summary any more:
  // until 16 Dec that instruction was how a promise with no row got out, and the sentence about work
  // is code's now, written only when a row exists.
  const body = harness.minimalChatBodies.at(-1)!;
  const sent = JSON.stringify(body.messages);
  assert(!sent.includes("بدأ الملخص في الخلفية"), sent);
});

Deno.test("a file that arrives with «لخص لي الكتاب» is work, not an offer", async () => {
  const harness = makeHarness({ minimalChatKey: "mk" });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  harness.telegram.downloads.set(
    "file-3",
    new TextEncoder().encode(
      Array.from({ length: 12 }, (_, i) => `سطر رقم ${i + 1} فيه كلام عن الإدارة والتكلفة`).join("\n"),
    ),
  );

  await harness.webhook(telegramUpdate({
    updateId: 87,
    chatId: CHAT_ID,
    userId: TELEGRAM_USER_ID,
    text: "لخص لي الكتاب",
    document: { fileId: "file-3", fileName: "كتاب.txt", mimeType: "text/plain", fileSize: 400 },
  }));

  // He said what he wanted, so the work opened on the spot and nobody asked him again.
  assertEquals(harness.queuedJobs.length, 1);
  assertEquals((harness.queuedJobs[0].payload as Record<string, unknown>).document_id, "doc-1");
  const sent = JSON.stringify(harness.minimalChatBodies.at(-1)!.messages);
  // No instruction to announce it: the announcement is code's, and the job row above is what backs it.
  assert(!sent.includes("بدأ الملخص في الخلفية"), sent);
  assert(!sent.includes("تحب تلخصه ولا نذاكر منه"), sent);
  // And the facts are silent on this branch: no file name, no page count, no subject line to recite.
  assert(!sent.includes("كتاب.txt"), sent);
  assert(!sent.includes("عدد الصفحات"), sent);
  assert(!sent.includes("من الأول"), sent);
});

Deno.test("a file with no instruction is the one case that gets the offer", async () => {
  const harness = makeHarness({ minimalChatKey: "mk" });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  harness.telegram.downloads.set(
    "file-4",
    new TextEncoder().encode(
      Array.from({ length: 12 }, (_, i) => `سطر رقم ${i + 1} فيه كلام عن الإدارة والتكلفة`).join("\n"),
    ),
  );

  await harness.webhook(telegramUpdate({
    updateId: 88,
    chatId: CHAT_ID,
    userId: TELEGRAM_USER_ID,
    document: { fileId: "file-4", fileName: "كتاب.txt", mimeType: "text/plain", fileSize: 400 },
  }));

  // No words came with it, so no work opens yet: she says what it is and offers - and here the name
  // and the page count are exactly what make the question mean something.
  assertEquals(harness.queuedJobs.length, 0);
  const sent = JSON.stringify(harness.minimalChatBodies.at(-1)!.messages);
  assert(sent.includes("تحب تلخصه ولا نذاكر منه"), sent);
  assert(!sent.includes("بدأ الملخص في الخلفية"), sent);
  assert(sent.includes("كتاب.txt"), sent);
});

Deno.test("a fresh account: file, «لخصه», and the summary arrives as a second message", async () => {
  // Not his account and not his history: a new store, a new chat, nothing kept and nothing said
  // before. The flow has to work from zero, because that is how every other account starts.
  const harness = makeHarness({ minimalChatKey: "mk" });
  // A fresh store is a fresh account as far as the code can see: nothing kept, nothing said, no
  // history to lean on. The chat id is the harness's linked one; the state is what is new.
  const FRESH_CHAT = CHAT_ID;
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  harness.telegram.downloads.set(
    "fresh-1",
    new TextEncoder().encode(
      Array.from({ length: 30 }, (_, i) => `سطر رقم ${i + 1} عن الإدارة والتكلفة والقرار`).join("\n"),
    ),
  );

  await harness.webhook(telegramUpdate({
    updateId: 301,
    chatId: FRESH_CHAT,
    userId: TELEGRAM_USER_ID,
    document: { fileId: "fresh-1", fileName: "كتاب.txt", mimeType: "text/plain", fileSize: 900 },
  }));
  assertEquals(harness.keptDocuments.length, 1);
  assertEquals(harness.queuedJobs.length, 0, "a file alone opens nothing");

  await harness.webhook(telegramUpdate({
    updateId: 302,
    chatId: FRESH_CHAT,
    userId: TELEGRAM_USER_ID,
    text: "لخصه",
  }));
  assertEquals(harness.queuedJobs.length, 1, "the acceptance opens the job");

  // The worker half, run against the job the channel wrote: it reads the file, walks it in batches,
  // and delivers one second message with the coverage line.
  const { runDocumentSummaryJob } = await import("../_shared/document_summary_job.ts");
  const job = harness.queuedJobs[0];
  const payload = job.payload as Record<string, unknown>;
  const delivered: string[] = [];
  const batches: string[] = [];
  const finished: Record<string, unknown>[] = [];
  const run = await runDocumentSummaryJob({
    client: { from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: { id: "doc-1" }, error: null }) }), order: () => Promise.resolve({ data: [{ position: 0, label: "الجزء 1", body: "نص" }], error: null }) }) }) }) },
    complete: (messages: { role: string; content: string }[]) => {
      batches.push(messages[1].content);
      return Promise.resolve("ملخص بالعامية عن الإدارة");
    },
    finish: (input: Record<string, unknown>) => {
      finished.push(input);
      return Promise.resolve(true);
    },
    saveProgress: () => Promise.resolve(),
    deliver: (text: string) => {
      delivered.push(text);
      return Promise.resolve({ delivered: true, messageId: "second-1" });
    },
    pages: {
      totalPages: 60,
      readPages: (from: number, to: number) => Promise.resolve({ text: `صفحات ${from}-${to}`, pages: [from, to] }),
    },
    log: () => {},
  }, {
    id: "job-fresh",
    user_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    job_type: "document_summary",
    payload,
  });

  assertEquals(run.status, "completed");
  // One second message, in her words, and it says what it covered: the whole book, not a slice.
  assertEquals(delivered.length, 1);
  assert(delivered[0].includes("ملخص بالعامية"), delivered[0]);
  assert(delivered[0].includes("بيغطي الكتاب كله — 60 صفحة"), delivered[0]);
  assertEquals(batches.length, 6, "60 pages in batches of 10");
  assertEquals(finished.at(-1)!.status, "completed");
});

Deno.test("the reflex reaction is placed at the turn boundary and stays on his message after the turn", async () => {
  const harness = makeHarness({ minimalChatKey: "mk" });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);

  await harness.webhook(telegramUpdate({
    updateId: 910,
    chatId: CHAT_ID,
    userId: TELEGRAM_USER_ID,
    text: "الكتاب ده بيقول إيه؟",
  }));
  await harness.settle();

  const placed = harness.telegram.reactions.filter((row) => row.emoji !== null);
  const cleared = harness.telegram.reactions.filter((row) => row.emoji === null);
  assert(placed.length === 1, `expected one reflex, got ${placed.length}`);
  // His instruction, 16 Dec: the reaction stays on his message. A clear row here is the flicker
  // he asked us to remove.
  assert(cleared.length === 0, `the reflex was cleared ${cleared.length} times`);
  assert(placed[0].emoji === "👀", `unexpected reflex ${placed[0].emoji}`);
  assert(placed[0].messageId === 910 + 100, `placed on the wrong message: ${placed[0].messageId}`);
});

Deno.test("a turn that answers in under a second does not flicker a reaction", async () => {
  const harness = makeHarness({ minimalChatKey: "mk", reflexDelayMs: 10_000 });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);

  await harness.webhook(telegramUpdate({
    updateId: 911,
    chatId: CHAT_ID,
    userId: TELEGRAM_USER_ID,
    text: "إيه الأخبار؟",
  }));
  await harness.settle();

  assert(harness.telegram.reactions.length === 0, `a fast turn reacted: ${JSON.stringify(harness.telegram.reactions)}`);
});

Deno.test("a reaction that fails costs the turn nothing", async () => {
  const harness = makeHarness({ minimalChatKey: "mk" });
  const secret = await harness.startLinking();
  await harness.completeLink(GOOD_TOKEN, secret);
  harness.telegram.failReactions = true;

  await harness.webhook(telegramUpdate({
    updateId: 912,
    chatId: CHAT_ID,
    userId: TELEGRAM_USER_ID,
    text: "إيه الأخبار؟",
  }));
  await harness.settle();

  assert(harness.telegram.sent.length > 0, "the turn produced no answer when the reaction failed");
});

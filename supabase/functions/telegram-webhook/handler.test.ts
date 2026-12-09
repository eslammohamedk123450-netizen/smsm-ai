import { readConfig } from "./config.ts";
import { createHandler, secretsMatch } from "./handler.ts";
import { MemoryStore } from "./store.ts";
import type { SessionProvider } from "./session.ts";
import { createSpeech } from "./speech.ts";
import type { TelegramClient } from "./telegram_api.ts";
import {
  assert,
  assertEquals,
  assertIncludes,
  assertNotIncludes,
  FakeTelegram,
  telegramCallback,
  telegramUpdate,
} from "./test_support.ts";

const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ACCOUNT_NAME = "سمسم";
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
  /** null = the transcriber is down; a string = what it hears. */
  transcript?: string | null;
  /** The answer the router gives, when a test cares how long it is. */
  answer?: string;
  /** Bytes our storage returns for a signed file URL; null = the download fails. */
  storage?: Uint8Array | null;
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
    TELEGRAM_OWNER_ACCOUNT: `${USER_ID}|qa@smsm-ai.example`,
  };
  if (options.botToken !== null) {
    env.TELEGRAM_BOT_TOKEN = options.botToken ?? "123:token";
  }
  const config = readConfig((key) => env[key]);

  const store = new MemoryStore(now);
  const telegram = new FakeTelegram();
  const routerCalls: RouterCall[] = [];
  const otherCalls: string[] = [];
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
    if (url.includes("/auth/v1/token?grant_type=pkce")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        auth_code?: string;
        code_verifier?: string;
      };
      const ok = body.auth_code === "good-code" &&
        typeof body.code_verifier === "string" && body.code_verifier.length > 0;
      return Promise.resolve(
        ok
          ? Response.json({ access_token: GOOD_TOKEN })
          : new Response(JSON.stringify({ error: "invalid_grant" }), {
            status: 400,
          }),
      );
    }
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
    if (url.includes("/rest/v1/rpc/telegram_speech_secret")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        p_slot?: string;
      };
      const value = body.p_slot === "deepgram"
        ? "deepgram-test-key"
        : "elevenlabs-test-key";
      return Promise.resolve(
        new Response(JSON.stringify(value), { status: 200 }),
      );
    }
    if (url.startsWith("https://api.deepgram.com/v1/listen")) {
      if (options.transcript === null) {
        return Promise.resolve(new Response("{}", { status: 502 }));
      }
      return Promise.resolve(
        Response.json({
          results: {
            channels: [{
              alternatives: [{
                transcript: options.transcript ??
                  "إزيك يا سولينا، إيه أخبار المشروع؟",
                confidence: 0.98,
              }],
            }],
          },
        }),
      );
    }
    if (url.startsWith("https://api.elevenlabs.io/v1/text-to-speech/")) {
      return Promise.resolve(
        new Response(new Uint8Array([1, 2, 3, 4, 5]), {
          status: 200,
          headers: { "content-type": "audio/mpeg" },
        }),
      );
    }
    if (url.includes("/storage/v1/object/sign/")) {
      if (options.storage === null) {
        return Promise.resolve(new Response("nope", { status: 403 }));
      }
      return Promise.resolve(
        new Response(
          (options.storage ??
            new Uint8Array([37, 80, 68, 70])) as unknown as BodyInit,
          {
            status: 200,
            headers: { "content-type": "application/pdf" },
          },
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
    speech: createSpeech({
      supabaseUrl: config.supabaseUrl,
      serviceRoleKey: config.serviceRoleKey,
      fetchImpl,
      log: () => {},
    }),
    fetchImpl,
    now,
    directory: {
      displayName: (userId: string) =>
        Promise.resolve(userId === USER_ID ? ACCOUNT_NAME : null),
    },
    logger: () => {},
    background: (task) => {
      pending.push(task);
    },
  });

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

  /** Runs /link and pulls the secret out of the button the bot sent. */
  async function startLinking(): Promise<string> {
    await webhook(
      telegramUpdate({
        updateId: 10,
        text: "/link",
        chatId: CHAT_ID,
        userId: TELEGRAM_USER_ID,
      }),
    );
    const button = telegram.sent.at(-1)?.buttons[0];
    assert(button, "no link button was sent");
    const data = button.callbackData ?? "";
    const match = /^link:([a-f0-9]{32})$/.exec(data);
    assert(match, `no link secret in the button: ${data}`);
    return match![1];
  }

  /** Follows the button: /link must answer with a redirect, not a page. */
  async function openLink(secret: string): Promise<Response> {
    return await handler(
      new Request(
        `https://project.supabase.co/functions/v1/telegram-webhook/link?t=${secret}`,
      ),
    );
  }

  /** The tap: Telegram delivers a callback_query from the chat the button is in. */
  async function tap(
    secret: string,
    options: {
      chatId?: number;
      userId?: number;
      messageId?: number;
      firstName?: string;
    } = {},
  ): Promise<Response> {
    return await webhook(
      telegramCallback({
        updateId: 200 + Math.floor(Math.random() * 1000),
        chatId: options.chatId ?? CHAT_ID,
        userId: options.userId ?? TELEGRAM_USER_ID,
        messageId: options.messageId ?? 500,
        firstName: options.firstName,
        data: `link:${secret}`,
      }),
    );
  }

  /** The whole flow, as the user does it: /link, then one tap. */
  async function linkAccount(): Promise<void> {
    const secret = await startLinking();
    await tap(secret);
  }

  return {
    handler,
    config,
    store,
    telegram,
    routerCalls,
    otherCalls,
    webhook,
    openLink,
    tap,
    linkAccount,
    startLinking,
    settle,
    clock,
    now,
  };
}

/** A plain message from the owner, answered by the router. */
async function ask(harness: ReturnType<typeof makeHarness>, text: string) {
  await harness.linkAccount();
  harness.telegram.sent.length = 0;
  await harness.webhook(
    telegramUpdate({
      updateId: 300,
      text,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );
}

const SIGNED =
  "https://project.supabase.co/storage/v1/object/sign/suly-media/x/%D9%81.pdf?token=abc";

Deno.test("a generated file arrives as a file, and its link does not", async () => {
  const harness = makeHarness({
    answer:
      `الملف جاهز، حمّله من هنا (الرابط صالح لمدة ساعة):\n[دليل الذكاء الاصطناعي.pdf](${SIGNED})`,
  });
  await ask(harness, "اعمل لي pdf");

  const document = harness.telegram.documents.at(-1);
  assertEquals(document?.filename, "دليل الذكاء الاصطناعي.pdf");
  assertEquals(document?.byteLength, 4);
  assertEquals(document?.mimeType, "application/pdf");

  const text = harness.telegram.sent.at(-1)?.text ?? "";
  assertNotIncludes(text, "storage/v1/object", "the signed link went out");
  assertNotIncludes(text, "project.supabase.co", "our host went out");
  assertNotIncludes(text, "صالح لمدة", "the expiry note stayed behind");
  assertIncludes(text, "الملف جاهز");
  assertIncludes(text, "دليل الذكاء الاصطناعي.pdf");
});

Deno.test("a file that cannot be fetched is said plainly, never linked", async () => {
  const harness = makeHarness({
    answer: `الملف جاهز:\n[دليل.pdf](${SIGNED})`,
    storage: null,
  });
  await ask(harness, "اعمل لي pdf");

  assertEquals(harness.telegram.documents.length, 0);
  const text = harness.telegram.sent.at(-1)?.text ?? "";
  assertNotIncludes(text, "project.supabase.co", "our host went out");
  assertIncludes(text, "مش قدرت أحمّله");
});

Deno.test("a link the agent found on the web is left alone", async () => {
  const harness = makeHarness({
    answer: "شوف ده: https://example.com/article",
  });
  await ask(harness, "دور لي");

  assertEquals(harness.telegram.documents.length, 0);
  assertIncludes(
    harness.telegram.sent.at(-1)?.text ?? "",
    "https://example.com/article",
  );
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

Deno.test("/health says which pieces are wired, and prints none of them", async () => {
  const harness = makeHarness();
  const response = await harness.handler(
    new Request(
      "https://project.supabase.co/functions/v1/telegram-webhook/health",
    ),
  );
  const text = await response.text();
  const body = JSON.parse(text) as {
    checks: Record<string, boolean>;
    reason: string;
  };
  assertEquals(body.checks.service_role_key, true);
  assertEquals(body.checks.bot_token, true);
  assertEquals(body.checks.webhook_secret, true);
  assertEquals(text.includes("service-role-key"), false);
  assertEquals(text.includes("123:token"), false);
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
  assertIncludes(text, "سولينا");
  assertIncludes(text, "مساعد Suly");
  assertIncludes(text, "/link");
  // Greeting, one line on what it is, one line on linking - no wall of text.
  assertEquals(text.split("\n\n").length, 3);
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

Deno.test("/link sends a short message with a button, and no URL in the text", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  assertEquals(secret.length, 32);
  const sent = harness.telegram.sent.at(-1)!;
  assertNotIncludes(sent.text, "http");
  assert(sent.text.split("\n").length <= 3, "the link message must be 3 lines");
  assertEquals(sent.buttons.length, 1);
  assertEquals(sent.buttons[0].url, undefined, "the button is a tap, not a URL");
  assertEquals(sent.buttons[0].callbackData, `link:${secret}`);
  assert(
    `link:${secret}`.length <= 64,
    "Telegram caps callback_data at 64 bytes",
  );
});

Deno.test("the /link button binds the chat on a tap, with no browser", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  const button = harness.telegram.sent.at(-1)!.buttons[0];
  assertEquals(button.callbackData, `link:${secret}`);
  assertEquals(button.url, undefined, "no URL may be shown or opened");

  await harness.tap(secret);

  const link = await harness.store.getLink(TELEGRAM_USER_ID);
  assertEquals(link?.userId, USER_ID);
  assertEquals(link?.userEmail, "qa@smsm-ai.example");
  assertEquals(harness.telegram.answered.at(-1)?.text, "تم الربط");
  assertIncludes(harness.telegram.lastText, "حسابك مربوط");
});

Deno.test("a tap from another chat cannot spend someone else's link", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.tap(secret, { chatId: 555009, userId: 777009 });
  assertEquals(await harness.store.getLink(777009), null);
  assertEquals(harness.telegram.answered.at(-1)?.text, "الزرار ده مش ليك");

  // The real chat can still use it.
  await harness.tap(secret);
  assertEquals((await harness.store.getLink(TELEGRAM_USER_ID))?.userId, USER_ID);
});

Deno.test("the tap greets by the account name, not the Telegram name", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.tap(secret, { firstName: "Swaf" });
  const greeting = harness.telegram.sent.at(-1)?.text ?? "";
  assertEquals(greeting.includes("تمام يا سمسم"), true);
  assertEquals(greeting.includes("Swaf"), false);
});

Deno.test("a link button works once", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  await harness.tap(secret);
  harness.telegram.sent.length = 0;

  await harness.tap(secret, { chatId: 555002, userId: 777002 });
  assertEquals(await harness.store.getLink(777002), null);
  assertEquals(harness.telegram.answered.at(-1)?.text, "الزرار ده مش ليك");
});

Deno.test("an expired button is refused with a plain reason", async () => {
  const harness = makeHarness();
  const secret = await harness.startLinking();
  harness.clock.value += 16 * 60_000;
  harness.telegram.sent.length = 0;

  await harness.tap(secret);
  assertIncludes(
    harness.telegram.answered.at(-1)?.text ?? "",
    "خلص وقته",
  );
  assertEquals(await harness.store.getLink(TELEGRAM_USER_ID), null);
});

Deno.test("a chat that is already linked is not bound twice", async () => {
  const harness = makeHarness();
  await harness.linkAccount();
  // /link refuses to hand out a second button to a linked chat, so the secret
  // comes straight from the store: the tap itself must still refuse.
  const request = await harness.store.issueLinkRequest(
    TELEGRAM_USER_ID,
    CHAT_ID,
    15,
  );
  await harness.tap(request.secret);
  assertEquals(harness.telegram.answered.at(-1)?.text, "حسابك مربوط بالفعل");
  assertEquals((await harness.store.getLink(TELEGRAM_USER_ID))?.userId, USER_ID);
});

Deno.test("after linking, a message goes to the real agent as the linked user", async () => {
  const harness = makeHarness();
  await harness.linkAccount();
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
  assertEquals(call.body.stream, false);
  const messages = call.body.messages as { role: string; content: string }[];
  assertEquals(messages.at(-1), {
    role: "user",
    content: "لخص لي آخر شغل النهاردة",
  });
  assertEquals(harness.telegram.lastText, "ده رد الوكيل.");
});

Deno.test("the thread continues: the second message carries the history", async () => {
  const harness = makeHarness();
  await harness.linkAccount();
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

Deno.test("a router failure is explained, not swallowed", async () => {
  const harness = makeHarness({
    router: () =>
      new Response(JSON.stringify({ error: "الخدمة تحت الصيانة حاليًا." }), {
        status: 503,
      }),
  });
  await harness.linkAccount();
  await harness.webhook(
    telegramUpdate({
      updateId: 30,
      text: "أي سؤال",
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
    }),
  );
  assertIncludes(harness.telegram.lastText, "تحت الصيانة");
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
  await harness.linkAccount();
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
  await harness.linkAccount();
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
  await harness.linkAccount();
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
  await harness.linkAccount();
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
  assertIncludes(messages.at(-1)!.content, "[محتوى الملف: notes.md]");
  assertIncludes(messages.at(-1)!.content, "سطر تاني");
});

Deno.test("a photo is refused in plain words rather than silently dropped", async () => {
  const harness = makeHarness();
  await harness.linkAccount();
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
  assertIncludes(harness.telegram.lastText, "الصور مش مدعومة");
  assertEquals(harness.routerCalls.length, 0);
});

Deno.test("an oversized file is refused before it is fetched", async () => {
  const harness = makeHarness();
  await harness.linkAccount();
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
  await harness.linkAccount();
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
  await harness.linkAccount();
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

Deno.test("a voice note is heard, shown back, and answered as text", async () => {
  const harness = makeHarness();
  await harness.linkAccount();
  harness.telegram.sent.length = 0;
  harness.telegram.downloads.set("voice-1", new Uint8Array([9, 9, 9, 9]));

  await harness.webhook(
    telegramUpdate({
      updateId: 60,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      voice: { fileId: "voice-1" },
    }),
  );

  // What was heard comes back first, as a reply to the voice note itself, so a
  // wrong transcription is visible instead of showing up as a strange answer.
  const heard = harness.telegram.sent[0];
  assert(heard, "nothing was sent");
  assertIncludes(heard.text, "🎤");
  assertIncludes(heard.text, "إزيك يا سولينا");
  assertEquals(heard.replyToMessageId, 100 + 60);
  assertEquals(heard.markdown, false);

  // The transcript went to the same agent the app talks to.
  assertEquals(harness.routerCalls.length, 1);
  const sent = harness.routerCalls[0].body.messages as {
    role: string;
    content: string;
  }[];
  assertEquals(sent.at(-1)?.role, "user");
  assertIncludes(sent.at(-1)?.content ?? "", "إزيك يا سولينا");

  // And the answer comes back as text: voice is opt-in, because a spoken reply
  // spends the owner's ElevenLabs credits.
  assertEquals(harness.telegram.voices.length, 0);
  assertEquals(harness.telegram.sent.length, 2);
  assertIncludes(harness.telegram.lastText, "ده رد الوكيل");
});

Deno.test("a voice note nobody can transcribe gets a sentence, not an answer", async () => {
  const harness = makeHarness({ transcript: null });
  await harness.linkAccount();
  harness.telegram.sent.length = 0;
  harness.telegram.downloads.set("voice-2", new Uint8Array([1]));

  await harness.webhook(
    telegramUpdate({
      updateId: 61,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      voice: { fileId: "voice-2" },
    }),
  );

  assertEquals(harness.routerCalls.length, 0);
  assertEquals(harness.telegram.voices.length, 0);
  assertIncludes(harness.telegram.lastText, "مش قادر أسمع");
});

Deno.test("asking for voice in the message gets a voice note", async () => {
  const harness = makeHarness();
  await harness.linkAccount();
  harness.telegram.sent.length = 0;

  await harness.webhook(
    telegramUpdate({
      updateId: 64,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      text: "رد بصوت: إيه أخبار المشروع؟",
    }),
  );

  assertEquals(harness.telegram.voices.length, 1);
  assertEquals(harness.telegram.voices[0].mimeType, "audio/mpeg");
  assert(harness.telegram.voices[0].byteLength > 0, "empty audio");
  assertEquals(
    harness.telegram.sent.length,
    0,
    "a spoken answer must not also go out as text",
  );
});

Deno.test("a voice note that asks to be answered in voice gets one", async () => {
  const harness = makeHarness({ transcript: "إيه الأخبار؟ رد بصوت" });
  await harness.linkAccount();
  harness.telegram.sent.length = 0;
  harness.telegram.downloads.set("voice-5", new Uint8Array([1]));

  await harness.webhook(
    telegramUpdate({
      updateId: 65,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      voice: { fileId: "voice-5" },
    }),
  );

  assertEquals(harness.telegram.voices.length, 1);
  // The transcript line still comes first, so a mis-heard word stays visible.
  assertEquals(harness.telegram.sent.length, 1);
  assertIncludes(harness.telegram.sent[0].text, "🎤");
});

Deno.test("an answer too long to speak says why, then arrives as text", async () => {
  const harness = makeHarness({ answer: "ط".repeat(900) });
  await harness.linkAccount();
  harness.telegram.sent.length = 0;

  await harness.webhook(
    telegramUpdate({
      updateId: 62,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      text: "رد بصوت: احكيلي كل حاجة",
    }),
  );

  assertEquals(harness.telegram.voices.length, 0);
  assertIncludes(harness.telegram.sent[0].text, "مش هينفع يتقال بصوت");
  assert(
    harness.telegram.lastText.length > 500,
    "the whole answer should be there as text",
  );
});

Deno.test("when the voice note cannot be sent, the answer still arrives as text", async () => {
  const harness = makeHarness();
  await harness.linkAccount();
  harness.telegram.sent.length = 0;
  harness.telegram.voiceError = "sendVoice failed (400): bad audio";

  await harness.webhook(
    telegramUpdate({
      updateId: 63,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      text: "بالفويس: إيه الأخبار؟",
    }),
  );

  assertEquals(harness.telegram.voices.length, 0);
  assertIncludes(harness.telegram.lastText, "ده رد الوكيل");
});

function mintRequest(token: string | null): Request {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return new Request(
    "https://project.supabase.co/functions/v1/telegram-webhook/handoff/mint",
    { method: "POST", headers },
  );
}

Deno.test("the app mints a code and Telegram spends it for a link", async () => {
  const harness = makeHarness();
  const response = await harness.handler(mintRequest(GOOD_TOKEN));
  assertEquals(response.status, 200);
  assertEquals(
    response.headers.get("Access-Control-Allow-Origin"),
    "*",
    "the web app calls this from its own origin",
  );
  const body = await response.json() as {
    ok: boolean;
    code: string;
    url: string;
    expires_in_seconds: number;
  };
  assert(body.ok, "minting should succeed");
  assert(body.code.length >= 32, "the code must not be guessable");
  assertIncludes(body.url, "https://t.me/solinassistantbot?start=");
  assertIncludes(body.url, encodeURIComponent(body.code));
  assertEquals(body.expires_in_seconds, 600);

  // Opening that link is Telegram sending /start <code>.
  await harness.webhook(
    telegramUpdate({
      updateId: 70,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      text: `/start ${body.code}`,
    }),
  );
  const link = await harness.store.getLink(TELEGRAM_USER_ID);
  assertEquals(link?.userId, USER_ID);
  assertIncludes(harness.telegram.lastText, "تم الربط");
});

Deno.test("a handoff code works once", async () => {
  const harness = makeHarness();
  const minted = await (await harness.handler(mintRequest(GOOD_TOKEN)))
    .json() as { code: string };
  await harness.webhook(
    telegramUpdate({
      updateId: 71,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      text: `/start ${minted.code}`,
    }),
  );
  assertEquals((await harness.store.getLink(TELEGRAM_USER_ID))?.userId, USER_ID);

  // A different chat tries the same code.
  harness.telegram.sent.length = 0;
  await harness.webhook(
    telegramUpdate({
      updateId: 72,
      chatId: 555002,
      userId: 777002,
      text: `/start ${minted.code}`,
    }),
  );
  assertIncludes(harness.telegram.lastText, "اتستخدم قبل كده");
  assertEquals(await harness.store.getLink(777002), null);
});

Deno.test("a handoff code dies after ten minutes", async () => {
  const harness = makeHarness();
  const minted = await (await harness.handler(mintRequest(GOOD_TOKEN)))
    .json() as { code: string };
  harness.clock.value += 11 * 60_000;
  await harness.webhook(
    telegramUpdate({
      updateId: 73,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      text: `/start ${minted.code}`,
    }),
  );
  assertIncludes(harness.telegram.lastText, "خلص وقته");
  assertEquals(await harness.store.getLink(TELEGRAM_USER_ID), null);
});

Deno.test("minting without a real session is refused", async () => {
  const harness = makeHarness();
  const missing = await harness.handler(mintRequest(null));
  assertEquals(missing.status, 401);
  assertEquals((await missing.json() as { error: string }).error, "missing_token");

  const wrong = await harness.handler(mintRequest("not-a-token"));
  assertEquals(wrong.status, 401);
  assertEquals((await wrong.json() as { error: string }).error, "invalid_token");
});

Deno.test("a code minted for one account never links another", async () => {
  const harness = makeHarness();
  const minted = await (await harness.handler(mintRequest(GOOD_TOKEN)))
    .json() as { code: string };
  await harness.webhook(
    telegramUpdate({
      updateId: 74,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      text: `/start ${minted.code}`,
    }),
  );
  const link = await harness.store.getLink(TELEGRAM_USER_ID);
  assertEquals(link?.userId, USER_ID);
  assertEquals(link?.userEmail, "qa@smsm-ai.example");
});

Deno.test("a linked chat is not moved to another account by a code", async () => {
  const harness = makeHarness();
  await harness.linkAccount();
  const minted = await (await harness.handler(mintRequest(GOOD_TOKEN)))
    .json() as { code: string };
  harness.telegram.sent.length = 0;
  await harness.webhook(
    telegramUpdate({
      updateId: 75,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      text: `/start ${minted.code}`,
    }),
  );
  assertEquals((await harness.store.getLink(TELEGRAM_USER_ID))?.userId, USER_ID);
  assertIncludes(harness.telegram.lastText, "حسابك مربوط");
});

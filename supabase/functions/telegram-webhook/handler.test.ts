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
const ATTACHMENT_ASSET_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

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
  /** Status of the invites lane's page; null = it times out. */
  invitePage?: number | null;
  /** Makes the attachment registration fail, so the honest answer can be checked. */
  uploadFails?: boolean;
  /** The user has deposited no speech key, so a spoken request cannot be spoken. */
  noSpeechKey?: boolean;
  /** What the invite database says; null = the RPC fails. */
  inviteState?: {
    invites_left: number;
    granted_total: number;
    accepted_total: number;
    unseen_total: number;
    untold_total: number;
  } | null;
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
  const uploads: {
    accessToken: string;
    conversationId: string;
    messageId: string;
    bytes: number;
    mimeType: string;
    filename: string;
    resourceType: string;
  }[] = [];
  const media = {
    uploadFile: (input: {
      accessToken: string;
      conversationId: string;
      messageId: string;
      bytes: Uint8Array;
      mimeType: string;
      filename: string;
      resourceType: string;
    }) => {
      uploads.push({
        accessToken: input.accessToken,
        conversationId: input.conversationId,
        messageId: input.messageId,
        bytes: input.bytes.byteLength,
        mimeType: input.mimeType,
        filename: input.filename,
        resourceType: input.resourceType,
      });
      if (options.uploadFails) return Promise.resolve(null);
      return Promise.resolve({
        assetId: ATTACHMENT_ASSET_ID,
        url: "https://project.supabase.co/storage/v1/object/sign/media/file.bin",
      });
    },
  };
  const invitePageChecks: string[] = [];
  const inviteRpcCalls: string[] = [];
  /** Mutable, so a test can make the lane's page appear mid-flight. */
  const inviteState: { status: number | null } = {
    status: options.invitePage === undefined ? 200 : options.invitePage,
  };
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
      if (options.noSpeechKey) {
        return Promise.resolve(new Response("{}", { status: 404 }));
      }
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
    // The channel speaks through Speechify first and falls back to ElevenLabs, so both engines are
    // stubbed here. Without the first one the speech tests were red for a reason that had nothing to
    // do with the channel: the harness answered 404 and the reply honestly went out as text.
    if (url.startsWith("https://api.sws.speechify.com/v1/audio/speech")) {
      return Promise.resolve(
        Response.json({ audio_data: btoa("\u0001\u0002\u0003\u0004\u0005") }),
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
    if (url.includes("/rest/v1/rpc/suly_invite_state_for")) {
      inviteRpcCalls.push("state");
      if (options.inviteState === null) {
        return Promise.resolve(new Response("boom", { status: 500 }));
      }
      return Promise.resolve(
        Response.json([options.inviteState ?? {
          invites_left: 3,
          granted_total: 5,
          accepted_total: 2,
          unseen_total: 0,
          untold_total: 0,
        }]),
      );
    }
    if (url.includes("/rest/v1/rpc/suly_create_invite_for")) {
      inviteRpcCalls.push("create");
      return Promise.resolve(Response.json([{ code: "W277ZQSC7D" }]));
    }
    if (url.includes("solina.suly.cloud/invite")) {
      invitePageChecks.push(`${init?.method ?? "GET"} ${url}`);
      if (inviteState.status === null) {
        return Promise.reject(new Error("timeout"));
      }
      return Promise.resolve(new Response(null, { status: inviteState.status }));
    }
    if (url.includes("/storage/v1/object/suly-media/")) {
      // Our own bucket, read by path with the service role: the file the router handed over.
      otherCalls.push(url);
      if (options.storage === null) {
        return Promise.resolve(new Response("nope", { status: 404 }));
      }
      return Promise.resolve(
        new Response(
          (options.storage ?? new Uint8Array([80, 75, 3, 4])) as unknown as BodyInit,
          { status: 200, headers: { "content-type": "application/octet-stream" } },
        ),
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
    media,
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

  /** The app mints a code for the signed-in account; Telegram spends it. */
  async function mintCode(): Promise<string> {
    const response = await handler(
      new Request(
        "https://project.supabase.co/functions/v1/telegram-webhook/handoff/mint",
        {
          method: "POST",
          headers: { Authorization: `Bearer ${GOOD_TOKEN}` },
        },
      ),
    );
    const body = await response.json() as { code?: string; error?: string };
    assert(
      body.code,
      `no handoff code was minted: ${response.status} ${
        JSON.stringify(body)
      }`,
    );
    return body.code!;
  }

  /** Follows an old minted /link URL: it must answer with a redirect, not a page. */
  async function openLink(secret: string): Promise<Response> {
    return await handler(
      new Request(
        `https://project.supabase.co/functions/v1/telegram-webhook/link?t=${secret}`,
      ),
    );
  }

  /** A tap on a button, from the chat the button was posted in. */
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

  /** The whole flow, as the app does it: mint a code, then send /start <code>. */
  async function linkAccount(): Promise<void> {
    const code = await mintCode();
    await webhook(
      telegramUpdate({
        // A distinct id: the channel answers each update_id once.
        updateId: 900 + Math.floor(Math.random() * 90),
        text: `/start ${code}`,
        chatId: CHAT_ID,
        userId: TELEGRAM_USER_ID,
      }),
    );
  }

  return {
    handler,
    config,
    store,
    telegram,
    routerCalls,
    otherCalls,
    uploads,
    invitePageChecks,
    inviteRpcCalls,
    inviteState,
    webhook,
    openLink,
    tap,
    linkAccount,
    mintCode,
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

Deno.test("/start on a linked account greets by the name on the account", async () => {
  const harness = makeHarness();
  await harness.linkAccount();
  await harness.webhook(
    telegramUpdate({ updateId: 12, text: "/start", firstName: "Swaf" }),
  );
  const text = harness.telegram.lastText;
  assertIncludes(text, "تمام يا سمسم");
  assertNotIncludes(text, "Swaf");
  assertIncludes(text, "حسابك مربوط");
  assertEquals(harness.routerCalls.length, 0);
});

Deno.test("an invite link is recognised and handed straight back", async () => {
  const harness = makeHarness({ invitePage: 200 });
  await harness.webhook(
    telegramUpdate({
      text: "خد الدعوة https://solina.suly.cloud/invite?code=abcd2345ef&utm=x، شكراً",
    }),
  );
  const text = harness.telegram.lastText;
  assertIncludes(text, "https://solina.suly.cloud/invite?code=ABCD2345EF");
  assertNotIncludes(text, "supabase.co");
  assertNotIncludes(text, "utm=");
  assertEquals(harness.routerCalls.length, 0);
});

Deno.test("a bare invite code is recognised only when it is the whole message", async () => {
  const harness = makeHarness({ invitePage: 200 });
  await harness.webhook(telegramUpdate({ text: " abcd2345ef " }));
  assertIncludes(
    harness.telegram.lastText,
    "https://solina.suly.cloud/invite?code=ABCD2345EF",
  );

  const other = makeHarness({ invitePage: 200 });
  await other.webhook(telegramUpdate({ text: "عايز اعرف abcd2345ef يعني ايه" }));
  assertNotIncludes(other.telegram.lastText, "solina.suly.cloud/invite");
});

Deno.test("an old path-shaped invite is accepted and answered in the new shape", async () => {
  const harness = makeHarness({ invitePage: 200 });
  await harness.webhook(
    telegramUpdate({ text: "https://solina.suly.cloud/invite/abcd2345ef" }),
  );
  assertIncludes(
    harness.telegram.lastText,
    "https://solina.suly.cloud/invite?code=ABCD2345EF",
  );
});

Deno.test("a broken invite link gets the invite-only line, not a dead URL", async () => {
  const harness = makeHarness();
  await harness.webhook(
    telegramUpdate({ text: "https://solina.suly.cloud/invite?code=abc" }),
  );
  const text = harness.telegram.lastText;
  assertNotIncludes(text, "solina.suly.cloud/invite");
  assertIncludes(text, "بالدعوة");
});

Deno.test("the invite link is withheld while the page does not answer", async () => {
  const harness = makeHarness({ invitePage: 404 });
  await harness.webhook(
    telegramUpdate({ text: "https://solina.suly.cloud/invite?code=ABCD2345EF" }),
  );
  const text = harness.telegram.lastText;
  assertNotIncludes(text, "solina.suly.cloud/invite", "a dead link went out");
  assertIncludes(text, "بالدعوة");
  assertIncludes(text, "مش شغال دلوقتي");
  // The probe is a HEAD, because a GET may be what spends the code.
  assertEquals(harness.invitePageChecks[0].startsWith("HEAD "), true);
});

Deno.test("a page that times out is treated as not answering", async () => {
  const harness = makeHarness({ invitePage: null });
  await harness.webhook(
    telegramUpdate({ text: "https://solina.suly.cloud/invite?code=ABCD2345EF" }),
  );
  assertNotIncludes(harness.telegram.lastText, "solina.suly.cloud/invite");
  assertIncludes(harness.telegram.lastText, "مش شغال دلوقتي");
});

Deno.test("the answer is cached, so messages do not probe every time", async () => {
  const harness = makeHarness({ invitePage: 200 });
  for (let index = 0; index < 3; index += 1) {
    await harness.webhook(
      telegramUpdate({
        updateId: 400 + index,
        text: "https://solina.suly.cloud/invite?code=ABCD2345EF",
      }),
    );
  }
  assertEquals(harness.invitePageChecks.length, 1);
  assertIncludes(harness.telegram.lastText, "solina.suly.cloud/invite");
});

Deno.test("a page that comes up starts working without a redeploy", async () => {
  const harness = makeHarness({ invitePage: 404 });
  await harness.webhook(
    telegramUpdate({ text: "https://solina.suly.cloud/invite?code=ABCD2345EF" }),
  );
  assertNotIncludes(harness.telegram.lastText, "solina.suly.cloud/invite");

  // The lane ships the page. Five minutes later the bot must offer it.
  harness.inviteState.status = 200;
  harness.clock.value += 6 * 60_000;
  await harness.webhook(
    telegramUpdate({
      updateId: 410,
      text: "https://solina.suly.cloud/invite?code=ABCD2345EF",
    }),
  );
  assertIncludes(harness.telegram.lastText, "solina.suly.cloud/invite");
  assertEquals(harness.invitePageChecks.length, 2);
});

Deno.test("a linked account asking for his balance gets the real numbers", async () => {
  const harness = makeHarness({
    inviteState: {
      invites_left: 3,
      granted_total: 5,
      accepted_total: 2,
      unseen_total: 0,
      untold_total: 0,
    },
  });
  await harness.linkAccount();
  harness.telegram.sent.length = 0;
  await harness.webhook(telegramUpdate({ updateId: 420, text: "عندي كام دعوة؟" }));

  const text = harness.telegram.lastText;
  assertIncludes(text, "فاضلك 3 دعوة من 5");
  assertIncludes(text, "2 سجلوا");
  assertEquals(harness.routerCalls.length, 0, "the agent is not asked");
  assertEquals(harness.inviteRpcCalls, ["state"]);
});

Deno.test("asking for an invite link mints one and shows the canonical link", async () => {
  const harness = makeHarness({ invitePage: 200 });
  await harness.linkAccount();
  harness.telegram.sent.length = 0;
  await harness.webhook(
    telegramUpdate({ updateId: 421, text: "ابعتلي لينك دعوة" }),
  );

  assertIncludes(
    harness.telegram.lastText,
    "https://solina.suly.cloud/invite?code=W277ZQSC7D",
  );
  assertEquals(harness.inviteRpcCalls, ["state", "create"]);
  assertEquals(harness.routerCalls.length, 0);
});

Deno.test("with nothing left, no code is minted and the balance is the answer", async () => {
  const harness = makeHarness({
    inviteState: {
      invites_left: 0,
      granted_total: 5,
      accepted_total: 5,
      unseen_total: 0,
      untold_total: 0,
    },
  });
  await harness.linkAccount();
  harness.telegram.sent.length = 0;
  await harness.webhook(
    telegramUpdate({ updateId: 422, text: "ابعتلي لينك دعوة" }),
  );

  assertIncludes(harness.telegram.lastText, "مفيش دعوات فاضلة");
  assertEquals(harness.inviteRpcCalls, ["state"]);
});

Deno.test("a code is not offered while the invite page does not answer", async () => {
  const harness = makeHarness({ invitePage: 404 });
  await harness.linkAccount();
  harness.telegram.sent.length = 0;
  await harness.webhook(
    telegramUpdate({ updateId: 423, text: "ابعتلي لينك دعوة" }),
  );

  assertNotIncludes(harness.telegram.lastText, "solina.suly.cloud/invite");
  assertIncludes(harness.telegram.lastText, "مش شغال دلوقتي");
});

Deno.test("a database that will not answer is said plainly, not guessed", async () => {
  const harness = makeHarness({ inviteState: null });
  await harness.linkAccount();
  harness.telegram.sent.length = 0;
  await harness.webhook(telegramUpdate({ updateId: 424, text: "كام دعوة عندي" }));

  assertIncludes(harness.telegram.lastText, "مش قادر أشوف الدعوات");
  assertEquals(harness.routerCalls.length, 0);
});

Deno.test("an ordinary use of the word does not hijack the agent", async () => {
  const harness = makeHarness({ invitePage: 200 });
  await harness.linkAccount();
  harness.telegram.sent.length = 0;
  await harness.webhook(
    telegramUpdate({ updateId: 425, text: "اعمل لي دعوة عشاء في مطعم حلو" }),
  );
  assertEquals(harness.inviteRpcCalls, []);
  assertEquals(harness.routerCalls.length, 1);
});

Deno.test("a linked account is answered by the agent, not by the invite rule", async () => {
  const harness = makeHarness();
  await harness.linkAccount();
  harness.telegram.sent.length = 0;
  await harness.webhook(
    telegramUpdate({ text: "https://solina.suly.cloud/invite?code=ABCD2345EF" }),
  );
  assertEquals(harness.routerCalls.length, 1);
  assertEquals(harness.telegram.lastText, "ده رد الوكيل.");
});

Deno.test("a stranger is told signup is invite-only, and is offered no way in", async () => {
  const harness = makeHarness();
  await harness.webhook(telegramUpdate({ text: "قولي أسعار الباقات" }));
  const text = harness.telegram.lastText;
  assertIncludes(text, "بالدعوة");
  assertIncludes(text, "لينك الدعوة");
  assertNotIncludes(text, "/link");
  assertNotIncludes(text, "http");
  assertEquals(harness.telegram.sent.at(-1)?.buttons.length, 0);
  assertEquals(harness.routerCalls.length, 0);
});

Deno.test("/link hands out nothing: signup is invite-only now", async () => {
  const harness = makeHarness();
  await harness.webhook(telegramUpdate({ text: "/link" }));
  const sent = harness.telegram.sent.at(-1)!;
  assertEquals(sent.buttons.length, 0, "no button may be offered");
  assertIncludes(sent.text, "بالدعوة");
  assertNotIncludes(sent.text, "http");
});

Deno.test("an old link button binds nothing when it is tapped", async () => {
  const harness = makeHarness();
  const request = await harness.store.issueLinkRequest(
    TELEGRAM_USER_ID,
    CHAT_ID,
    15,
  );
  await harness.tap(request.secret);

  assertEquals(
    await harness.store.getLink(TELEGRAM_USER_ID),
    null,
    "a tap must never bind an account",
  );
  assertEquals(
    harness.telegram.answered.at(-1)?.text,
    "الزرار ده مش شغال دلوقتي.",
  );
  assertEquals(harness.telegram.sent.length, 0);
});

Deno.test("a stranger cannot make themselves the account holder", async () => {
  const harness = makeHarness();
  // The exact path a stranger has: /link, then whatever the old button did.
  await harness.webhook(
    telegramUpdate({ text: "/link", chatId: 555009, userId: 777009 }),
  );
  const request = await harness.store.issueLinkRequest(777009, 555009, 15);
  await harness.tap(request.secret, { chatId: 555009, userId: 777009 });
  assertEquals(await harness.store.getLink(777009), null);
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
  assertIncludes(harness.telegram.lastText, "بالدعوة");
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

Deno.test("a photo is registered and the router is handed its asset id", async () => {
  // It used to be answered with "pictures are not supported yet" while the router already knew how
  // to turn a trusted attachment into an image part for a vision model. The gap was the channel.
  const harness = makeHarness();
  await harness.linkAccount();
  harness.telegram.downloads.set("p1", new Uint8Array([255, 216, 255, 224]));
  await harness.webhook(
    telegramUpdate({
      updateId: 80,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      text: "عدّل الصورة دي وخليها أفتح",
      photo: { fileId: "p1", fileSize: 4000 },
    }),
  );

  assertEquals(harness.uploads.length, 1);
  assertEquals(harness.uploads[0].resourceType, "image");
  assertEquals(harness.uploads[0].mimeType, "image/jpeg");
  const call = harness.routerCalls.at(-1)!;
  assertEquals(call.body.media_asset_ids, [ATTACHMENT_ASSET_ID]);
  assertEquals(harness.uploads[0].messageId, call.body.user_message_id as string);
  assertEquals(
    (call.body.messages as { content: string }[]).at(-1)!.content,
    "عدّل الصورة دي وخليها أفتح",
  );
});

Deno.test("a photo with no caption still carries a sentence the router accepts", async () => {
  const harness = makeHarness();
  await harness.linkAccount();
  harness.telegram.downloads.set("p2", new Uint8Array([1, 2, 3]));
  await harness.webhook(
    telegramUpdate({
      updateId: 81,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      photo: { fileId: "p2", fileSize: 3 },
    }),
  );
  const call = harness.routerCalls.at(-1)!;
  assertEquals(
    (call.body.messages as { content: string }[]).at(-1)!.content,
    "شوف الصورة اللي بعتّها",
  );
});

Deno.test("a photo that cannot be registered is said out loud, not answered around", async () => {
  const harness = makeHarness({ uploadFails: true });
  await harness.linkAccount();
  harness.telegram.downloads.set("p3", new Uint8Array([9, 9]));
  await harness.webhook(
    telegramUpdate({
      updateId: 82,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      text: "شوف الصورة",
      photo: { fileId: "p3", fileSize: 2 },
    }),
  );
  assertEquals(harness.routerCalls.length, 0);
  assertEquals(
    harness.telegram.lastText,
    "وصلت الصورة بس معرفتش أحفظها عندي. جرّب تبعتها تاني بعد شوية.",
  );
});

Deno.test("a PDF he sends is registered as a raw file and read, not called unreadable", async () => {
  const harness = makeHarness();
  await harness.linkAccount();
  harness.telegram.downloads.set("doc-pdf", new Uint8Array([37, 80, 68, 70]));
  await harness.webhook(
    telegramUpdate({
      updateId: 83,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      text: "لخص الملف ده",
      document: {
        fileId: "doc-pdf",
        fileName: "عقد-الإيجار.pdf",
        mimeType: "application/pdf",
        fileSize: 4,
      },
    }),
  );

  assertEquals(harness.uploads.length, 1);
  assertEquals(harness.uploads[0].resourceType, "raw");
  assertEquals(harness.uploads[0].mimeType, "application/pdf");
  assertEquals(harness.uploads[0].filename, "عقد-الإيجار.pdf");
  assertEquals(harness.routerCalls.at(-1)!.body.media_asset_ids, [
    ATTACHMENT_ASSET_ID,
  ]);
});

Deno.test("a Word file is read as a document, not decoded as text", async () => {
  // The old text check matched the letters "xml" inside the DOCX mime type, so a Word file was
  // decoded as UTF-8 and the model was handed a page of binary as if it were the document.
  const harness = makeHarness();
  await harness.linkAccount();
  harness.telegram.downloads.set("doc-docx", new Uint8Array([80, 75, 3, 4]));
  await harness.webhook(
    telegramUpdate({
      updateId: 84,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      document: {
        fileId: "doc-docx",
        fileName: "خطة.docx",
        mimeType:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        fileSize: 4,
      },
    }),
  );

  assertEquals(harness.uploads.length, 1);
  assertEquals(harness.uploads[0].resourceType, "raw");
  const call = harness.routerCalls.at(-1)!;
  assertEquals(call.body.media_asset_ids, [ATTACHMENT_ASSET_ID]);
  assertEquals(
    (call.body.messages as { content: string }[]).at(-1)!.content,
    "اقرأ الملف اللي بعتّه",
  );
});

Deno.test("a video he sends is registered as a video and handed to the router", async () => {
  const harness = makeHarness();
  await harness.linkAccount();
  harness.telegram.downloads.set("vid-1", new Uint8Array([0, 0, 0, 24]));
  await harness.webhook(
    telegramUpdate({
      updateId: 85,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      text: "شوف الفيديو ده",
      video: { fileId: "vid-1", mimeType: "video/mp4", fileSize: 4 },
    }),
  );

  assertEquals(harness.uploads.length, 1);
  assertEquals(harness.uploads[0].resourceType, "video");
  assertEquals(harness.uploads[0].mimeType, "video/mp4");
  assertEquals(harness.routerCalls.at(-1)!.body.media_asset_ids, [
    ATTACHMENT_ASSET_ID,
  ]);
});

Deno.test("a video type the storage gateway refuses is answered in words", async () => {
  const harness = makeHarness();
  await harness.linkAccount();
  await harness.webhook(
    telegramUpdate({
      updateId: 86,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      video: { fileId: "vid-2", fileName: "clip.avi", mimeType: "video/x-msvideo" },
    }),
  );
  assertEquals(harness.uploads.length, 0);
  assertEquals(harness.routerCalls.length, 0);
  assertEquals(harness.telegram.lastText, "نوع الرسالة دي مش مدعوم من تليجرام لسه. ابعتها من التطبيق.");
});

Deno.test("a type the router cannot read is still refused here, before anything is downloaded", async () => {
  // Old .doc is the honest case: the router only reads .docx, so letting it through would turn a
  // clear sentence into an error.
  const harness = makeHarness();
  await harness.linkAccount();
  await harness.webhook(
    telegramUpdate({
      updateId: 87,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      text: "اقرا الملف",
      document: {
        fileId: "doc-legacy",
        fileName: "قديم.doc",
        mimeType: "application/msword",
        fileSize: 4,
      },
    }),
  );
  assertEquals(harness.uploads.length, 0);
  assertEquals(harness.routerCalls.length, 0);
  assertEquals(
    harness.telegram.lastText,
    "مش عارف أقرا الملف ده كنص. ابعته من التطبيق.",
  );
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
  assertIncludes(harness.telegram.lastText, "بالدعوة");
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

Deno.test("a spoken request with no speech key still gets the answer, as text", async () => {
  // The degraded channel is not a broken one: without a key there is no audio, and the answer the
  // person asked for must still arrive. Silence would be worse than a plain reply.
  const harness = makeHarness({ noSpeechKey: true });
  await harness.linkAccount();
  harness.telegram.sent.length = 0;

  await harness.webhook(
    telegramUpdate({
      updateId: 67,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      text: "رد بصوت: إيه أخبار المشروع؟",
    }),
  );

  assertEquals(harness.telegram.voices.length, 0, "no key means no audio");
  assert(
    harness.telegram.sent.length >= 1,
    "the answer must still arrive, as text",
  );
  assert(
    (harness.telegram.lastText ?? "").length > 0,
    "an empty reply is not an answer",
  );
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

// ---------------------------------------------------------------------------------------------
// Approvals: a write the agent stopped before running, and the tap that lets it go.
// ---------------------------------------------------------------------------------------------

const APPROVAL_REQUEST_ID = "11111111-1111-4111-8111-111111111111";

function approvalBody(text = "الطلب ده محتاج موافقتك قبل ما أبعته."): Response {
  return new Response(
    JSON.stringify({
      response: {
        choices: [{ message: { role: "assistant", content: text } }],
      },
      agent_status: "needs_confirmation",
      approval: {
        tool: "connected_app.write",
        preview: {
          to: "someone@example.com",
          subject: "تقرير الأسبوع",
          body: "النص اللي هيتبعت زي ما هو.",
        },
        request_id: APPROVAL_REQUEST_ID,
        original_text: "ابعت إيميل التقرير لسامي",
      },
    }),
    { status: 200 },
  );
}

Deno.test("a write that needs approval shows what it would send, with two buttons", async () => {
  const harness = makeHarness({ router: () => approvalBody() });
  await harness.linkAccount();
  harness.telegram.sent.length = 0;
  await harness.webhook(
    telegramUpdate({
      updateId: 90,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      text: "ابعت إيميل التقرير لسامي",
    }),
  );

  const shown = harness.telegram.sent.at(-1)!;
  // The words he approves are the preview's own: the recipient, the subject and the body.
  assertIncludes(shown.text, "someone@example.com");
  assertIncludes(shown.text, "تقرير الأسبوع");
  assertIncludes(shown.text, "النص اللي هيتبعت زي ما هو");
  assertEquals(shown.buttons.length, 2);
  assertEquals(shown.buttons[0].callbackData, `ap:${APPROVAL_REQUEST_ID}`);
  assertEquals(shown.buttons[1].callbackData, `no:${APPROVAL_REQUEST_ID}`);
});

Deno.test("a tap on approve is its own request and names the approval it spends", async () => {
  const harness = makeHarness({ router: () => approvalBody() });
  await harness.linkAccount();
  const ask = telegramUpdate({
    updateId: 91,
    chatId: CHAT_ID,
    userId: TELEGRAM_USER_ID,
    text: "ابعت إيميل التقرير لسامي",
  });
  await harness.webhook(ask);
  const firstCall = harness.routerCalls.at(-1)!;
  const requestId = firstCall.body.request_id as string;

  await harness.webhook(
    telegramCallback({
      updateId: 92,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      messageId: 501,
      data: `ap:${requestId}`,
    }),
  );

  const approvalCall = harness.routerCalls.at(-1)!;
  assertEquals(approvalCall.body.connector_approval_request_id, requestId);
  assertEquals(
    approvalCall.body.connector_approval_original_text,
    "ابعت إيميل التقرير لسامي",
  );
  // The tap claims its own row: the router consumes the approval against a request that is running,
  // and a finished row is never re-opened. What the approval covers is read from what the asking turn
  // stored, so the tap does not resend the card.
  assert(
    approvalCall.body.request_id !== requestId,
    "the tap reused the finished request id instead of claiming its own row",
  );
  // The button message is rewritten so the same approval cannot be tapped twice.
  assertIncludes(harness.telegram.edits.at(-1)!.text, "وافقت");
  assertEquals(harness.telegram.answered.at(-1)!.text, "تمام، بتنفيذ.");
});

Deno.test("a tap on cancel runs nothing and says so", async () => {
  const harness = makeHarness({ router: () => approvalBody() });
  await harness.linkAccount();
  await harness.webhook(
    telegramUpdate({
      updateId: 93,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      text: "ابعت إيميل التقرير لسامي",
    }),
  );
  const callsBefore = harness.routerCalls.length;
  const requestId = harness.routerCalls.at(-1)!.body.request_id as string;
  await harness.webhook(
    telegramCallback({
      updateId: 94,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      messageId: 502,
      data: `no:${requestId}`,
    }),
  );

  assertEquals(harness.routerCalls.length, callsBefore);
  assertIncludes(harness.telegram.edits.at(-1)!.text, "اتلغى");
});

Deno.test("a chat that is not linked cannot approve anything", async () => {
  const harness = makeHarness({ router: () => approvalBody() });
  // No linkAccount: this is a stranger's chat.
  await harness.webhook(
    telegramCallback({
      updateId: 95,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      messageId: 503,
      data: `ap:${APPROVAL_REQUEST_ID}`,
    }),
  );
  assertEquals(harness.routerCalls.length, 0);
  assertEquals(harness.telegram.edits.length, 0);
});

Deno.test("an approval whose words are no longer in the thread is expired, not guessed", async () => {
  const harness = makeHarness({ router: () => approvalBody() });
  await harness.linkAccount();
  await harness.webhook(
    telegramUpdate({
      updateId: 96,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      text: "ابعت إيميل التقرير لسامي",
    }),
  );
  const callsBefore = harness.routerCalls.length;
  await harness.webhook(
    telegramCallback({
      updateId: 97,
      chatId: CHAT_ID,
      userId: TELEGRAM_USER_ID,
      messageId: 504,
      data: "ap:22222222-2222-4222-8222-222222222222",
    }),
  );

  assertEquals(harness.routerCalls.length, callsBefore);
  assertIncludes(harness.telegram.edits.at(-1)!.text, "مش موجود في المحادثة");
});

Deno.test("a file handed over by path is sent as the file itself", async () => {
  // The router references a built file as [name](solina-file:<encoded path>). The channel understood
  // only storage URLs, so that reference was dropped and the person got a link that does nothing -
  // which is what "I asked for a Word file twice and got nothing" looked like from his side.
  const path = "user-1/skills/chat/abc/خطة.docx";
  const harness = makeHarness({
    answer: `الملف جاهز: خطة.docx\n[خطة.docx](solina-file:${encodeURIComponent(path)})`,
  });
  await ask(harness, "اعمللي ملف وورد");

  const document = harness.telegram.documents.at(-1);
  assertEquals(document?.filename, "خطة.docx");
  assertEquals(document?.byteLength, 4);
  assert(
    harness.otherCalls.some((url) =>
      url.includes("/storage/v1/object/suly-media/user-1/skills/chat/abc/")
    ),
    `the object key must come from the answer, not be rebuilt: ${harness.otherCalls.join(",")}`,
  );
  assertNotIncludes(harness.telegram.sent.at(-1)?.text ?? "", "solina-file:", "the dead reference stayed in the text");
});

Deno.test("a path reference that cannot be fetched is said plainly, never left as a link", async () => {
  const harness = makeHarness({
    answer: "[خطة.docx](solina-file:user-1%2Fskills%2Fchat%2Fabc%2Fgone.docx)",
    storage: null,
  });
  await ask(harness, "اعمللي ملف وورد");

  assertEquals(harness.telegram.documents.length, 0);
  assertNotIncludes(harness.telegram.sent.at(-1)?.text ?? "", "solina-file:", "the dead reference stayed in the text");
});

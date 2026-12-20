/**
 * A device approval pressed as a button, and answered as a word, through the real webhook.
 *
 * These run the same handler the deployed function runs, with a fake PostgREST standing in
 * for the database and the fake Telegram client recording what the person would see.
 */

import { readConfig } from "./config.ts";
import { createHandler } from "./handler.ts";
import { MemoryStore } from "./store.ts";
import type { SessionProvider } from "./session.ts";
import type { TelegramClient } from "./telegram_api.ts";
import { assert, assertEquals, FakeTelegram } from "./test_support.ts";
import { fakeDeviceDb, fakeFetch, jobRow, type FakeDeviceDb } from "./device_fixtures.ts";

const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SECRET = "webhook-secret";
const CHAT_ID = 555001;
const TELEGRAM_USER_ID = 777001;
const JOB_ID = "11111111-1111-4111-8111-111111111111";

function harness(db: FakeDeviceDb) {
  const env: Record<string, string> = {
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_ANON_KEY: "anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
    TELEGRAM_WEBHOOK_SECRET: SECRET,
    TELEGRAM_PUBLIC_BASE_URL: "https://project.supabase.co/functions/v1/telegram-webhook",
    TELEGRAM_BOT_TOKEN: "123:token",
  };
  const config = readConfig((key) => env[key]);
  const store = new MemoryStore(() => Date.now());
  const telegram = new FakeTelegram();
  const pending: Promise<void>[] = [];
  const routerCalls: string[] = [];

  const session: SessionProvider = {
    forUser: () => Promise.resolve({ accessToken: "token", expiresAt: 1_900_000_000_000 }),
  };

  const rest = fakeFetch(db);
  const fetchImpl = (url: string, init?: RequestInit): Promise<Response> => {
    // The chat lane is a table read, answered here so a device test is not a test of the lane table.
    // The lane and its key in one answer, ahead of the plain lane read this url contains.
    if (url.includes("/rpc/suly_lane_models_with_key")) {
      return Promise.resolve(new Response(JSON.stringify([{ id: 32, provider_id: 9, model_identifier: "gpt-6-luna", name: "GPT-6 Luna", api_key: "sk-test" }]), { status: 200 }));
    }
    if (url.includes("/rpc/suly_lane_models")) {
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
    if (url.includes("/rest/v1/")) return rest(url, init);
    routerCalls.push(url);
    return Promise.resolve(new Response(JSON.stringify({ ok: false }), { status: 404 }));
  };

  const handler = createHandler({
    config,
    store,
    telegram: telegram as unknown as TelegramClient,
    session,
    fetchImpl,
    now: () => Date.now(),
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

  async function webhook(update: Record<string, unknown>): Promise<Response> {
    const response = await handler(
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
  }

  async function linked(): Promise<void> {
    await store.saveLink({
      telegramUserId: TELEGRAM_USER_ID,
      userId: USER_ID,
      userEmail: null,
      telegramUsername: null,
      telegramFirstName: "Samsam",
      linkedAt: new Date().toISOString(),
    });
  }

  return { webhook, linked, telegram, routerCalls };
}

function messageUpdate(updateId: number, text: string): Record<string, unknown> {
  return {
    update_id: updateId,
    message: {
      message_id: 100 + updateId,
      date: Math.floor(Date.now() / 1000),
      chat: { id: CHAT_ID, type: "private", first_name: "Samsam" },
      from: { id: TELEGRAM_USER_ID, is_bot: false, first_name: "Samsam" },
      text,
    },
  };
}

function callbackUpdate(updateId: number, data: string, fromId = TELEGRAM_USER_ID): Record<string, unknown> {
  return {
    update_id: updateId,
    callback_query: {
      id: `cb-${updateId}`,
      from: { id: fromId, is_bot: false, first_name: "Samsam" },
      message: {
        message_id: 42,
        chat: { id: CHAT_ID, type: "private" },
        text: "🔐 محتاج موافقتك",
      },
      data,
    },
  };
}

Deno.test("pressing «موافق» on the card decides the job and answers the button", async () => {
  const db = fakeDeviceDb({
    links: [{ telegram_user_id: TELEGRAM_USER_ID, user_id: USER_ID, revoked_at: null }],
    jobs: [jobRow({ user_id: USER_ID })],
  });
  const h = harness(db);
  await h.linked();

  await h.webhook(callbackUpdate(1, `dev:yes:${JOB_ID}`));

  assertEquals(h.telegram.answeredCallbacks.length, 1, "the spinner is stopped");
  assertEquals(h.telegram.answeredCallbacks[0].callbackQueryId, "cb-1");
  assertEquals(db.patches.length, 1);
  assertEquals(db.patches[0].body.decision, "approved");
  assert(
    h.telegram.sent.some((message) => message.text.includes("هنفّذ")),
    `the person is told it will run; got ${JSON.stringify(h.telegram.sent.map((m) => m.text))}`,
  );
});

Deno.test("pressing «لأ» closes the job and nothing runs", async () => {
  const db = fakeDeviceDb({
    links: [{ telegram_user_id: TELEGRAM_USER_ID, user_id: USER_ID, revoked_at: null }],
    jobs: [jobRow({ user_id: USER_ID })],
  });
  const h = harness(db);
  await h.linked();

  await h.webhook(callbackUpdate(2, `dev:no:${JOB_ID}`));

  assertEquals(db.patches[0].body.decision, "denied");
  assertEquals(db.patches[0].body.status, "denied");
  assert(
    h.telegram.sent.some((message) => message.text.includes("مش هينفّذ")),
    "the person is told nothing will run",
  );
});

Deno.test("a typed «موافق» answers the waiting card instead of the model", async () => {
  const db = fakeDeviceDb({
    links: [{ telegram_user_id: TELEGRAM_USER_ID, user_id: USER_ID, revoked_at: null }],
    jobs: [jobRow({ user_id: USER_ID })],
  });
  const h = harness(db);
  await h.linked();

  await h.webhook(messageUpdate(3, "موافق"));

  assertEquals(db.patches.length, 1);
  assertEquals(db.patches[0].body.decision, "approved");
  assertEquals(h.routerCalls.length, 0, "the model is not called for a decision");
});

Deno.test("a typed «تمام» is conversation, and still goes to the model", async () => {
  const db = fakeDeviceDb({
    links: [{ telegram_user_id: TELEGRAM_USER_ID, user_id: USER_ID, revoked_at: null }],
    jobs: [jobRow({ user_id: USER_ID })],
  });
  const h = harness(db);
  await h.linked();

  await h.webhook(messageUpdate(4, "تمام"));

  assertEquals(db.patches.length, 0, "nothing is decided");
  assert(h.routerCalls.length > 0, "the message reaches the agent as usual");
});

Deno.test("a late yes on an expired card is refused in the chat", async () => {
  const db = fakeDeviceDb({
    links: [{ telegram_user_id: TELEGRAM_USER_ID, user_id: USER_ID, revoked_at: null }],
    jobs: [jobRow({
      user_id: USER_ID,
      approval_expires_at: new Date(Date.now() - 60_000).toISOString(),
    })],
  });
  const h = harness(db);
  await h.linked();

  await h.webhook(callbackUpdate(5, `dev:yes:${JOB_ID}`));

  assertEquals(db.patches[0].body.decision, "expired");
  assert(
    h.telegram.sent.some((message) => message.text.includes("انتهت صلاحيتها")),
    "the person is told the card expired",
  );
});

Deno.test("a button pressed by an account with no link decides nothing", async () => {
  const db = fakeDeviceDb({
    links: [{ telegram_user_id: TELEGRAM_USER_ID, user_id: USER_ID, revoked_at: null }],
    jobs: [jobRow({ user_id: USER_ID })],
  });
  const h = harness(db);
  await h.linked();

  await h.webhook(callbackUpdate(6, `dev:yes:${JOB_ID}`, 999001));

  assertEquals(db.patches.length, 0, "a stranger decides nothing");
  assertEquals(h.telegram.answeredCallbacks.length, 0, "and the button is not answered as if it worked");
});

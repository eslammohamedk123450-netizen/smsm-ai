// Voice notes. What is proven here: a note is heard and its words become the person's message,
// the reply never mentions that anything was transcribed, and a note that cannot be heard is
// answered in words with the offer to type instead of being dropped.
import { readConfig } from "./config.ts";
import { createHandler } from "./handler.ts";
import { MemoryStore } from "./store.ts";
import type { SessionProvider } from "./session.ts";
import type { TelegramClient } from "./telegram_api.ts";
import { assert, assertEquals, assertNotIncludes, FakeTelegram } from "./test_support.ts";

const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SECRET = "webhook-secret";
const CHAT_ID = 555001;
const TELEGRAM_USER_ID = 777001;
const TRANSCRIPT = "افتح الملف اللي على المكتب";

function harness(options: { transcription?: () => Response; keyAvailable?: boolean } = {}) {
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
  const routerCalls: Record<string, unknown>[] = [];
  const transcriptionCalls: string[] = [];

  const session: SessionProvider = {
    forUser: () => Promise.resolve({ accessToken: "token", expiresAt: Date.now() + 3_600_000 }),
  };

  const fetchImpl = (url: string, init?: RequestInit): Promise<Response> => {
    if (url.includes("/rest/v1/rpc/suly_service_vault_use_secret")) {
      const key = options.keyAvailable === false ? null : "groq-test-key";
      return Promise.resolve(new Response(JSON.stringify(key), { status: 200 }));
    }
    if (url.includes("api.groq.com")) {
      transcriptionCalls.push(url);
      return Promise.resolve(options.transcription ? options.transcription() : new Response(
        JSON.stringify({ text: TRANSCRIPT, language: "ar", duration: 4.2 }),
        { status: 200 },
      ));
    }
    if (url.includes("/functions/v1/ai-router")) {
      routerCalls.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return Promise.resolve(new Response(
        JSON.stringify({ response: { choices: [{ message: { role: "assistant", content: "تمام." } }] } }),
        { status: 200 },
      ));
    }
    return Promise.resolve(new Response("{}", { status: 404 }));
  };

  const handler = createHandler({
    config,
    store,
    telegram: telegram as unknown as TelegramClient,
    session,
    fetchImpl,
    now: () => Date.now(),
    logger: () => {},
    env: () => undefined,
    background: (task) => {
      pending.push(task);
    },
  });

  async function settle(): Promise<void> {
    while (pending.length > 0) await Promise.all(pending.splice(0, pending.length));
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

  async function sendVoice(updateId: number, fileId = "voice-1"): Promise<void> {
    const response = await handler(
      new Request("https://project.supabase.co/functions/v1/telegram-webhook", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": SECRET },
        body: JSON.stringify({
          update_id: updateId,
          message: {
            message_id: 200 + updateId,
            date: Math.floor(Date.now() / 1000),
            chat: { id: CHAT_ID, type: "private", first_name: "Samsam" },
            from: { id: TELEGRAM_USER_ID, is_bot: false, first_name: "Samsam" },
            voice: { file_id: fileId, file_size: 4096, mime_type: "audio/ogg", duration: 4 },
          },
        }),
      }),
    );
    assertEquals(response.status, 200);
    await settle();
  }

  return { telegram, routerCalls, transcriptionCalls, linked, sendVoice };
}

Deno.test("a voice note becomes the person's own words and the reply never mentions transcription", async () => {
  const h = harness();
  await h.linked();
  h.telegram.downloads.set("voice-1", new Uint8Array([0x4f, 0x67, 0x67, 0x53]));

  await h.sendVoice(1);

  assertEquals(h.transcriptionCalls.length, 1, "the note was sent to be heard");
  assertEquals(h.routerCalls.length, 1, "the turn ran");
  assert(
    JSON.stringify(h.routerCalls[0]).includes(TRANSCRIPT),
    `the transcript is what the agent got: ${JSON.stringify(h.routerCalls[0]).slice(0, 300)}`,
  );
  const said = h.telegram.sent.map((message) => message.text).join("\n");
  assertNotIncludes(said, "تفريغ");
  assertNotIncludes(said, "تحويل الصوت");
  assertNotIncludes(said, "مش مدعوم");
});

Deno.test("a note that cannot be heard is answered in words, and the agent is not asked", async () => {
  const h = harness({ transcription: () => new Response(JSON.stringify({ error: "boom" }), { status: 500 }) });
  await h.linked();
  h.telegram.downloads.set("voice-2", new Uint8Array([1, 2, 3]));

  await h.sendVoice(2, "voice-2");

  assertEquals(h.routerCalls.length, 0, "nothing is invented for a note that was not heard");
  const said = h.telegram.sent.map((message) => message.text).join("\n");
  assert(said.includes("مقدرتش أسمع"), `the person is told plainly: ${said}`);
  assert(said.includes("تكتبها"), "and offered the way forward");
});

Deno.test("a silent note says it had no words rather than failing vaguely", async () => {
  const h = harness({ transcription: () => new Response(JSON.stringify({ text: "   " }), { status: 200 }) });
  await h.linked();
  h.telegram.downloads.set("voice-3", new Uint8Array([1, 2, 3]));

  await h.sendVoice(3, "voice-3");

  const said = h.telegram.sent.map((message) => message.text).join("\n");
  // Either sentence is honest: "no words in it" when the provider returns blank text, or
  // "could not hear it" when it refuses the file. What must never happen is silence, or the
  // agent being asked to answer a note nobody heard.
  assert(said.includes("مفيهاش كلام") || said.includes("مقدرتش أسمع"), said);
  assertEquals(h.routerCalls.length, 0, "no invented turn for a note with no words");
});

Deno.test("a download that fails is a sentence, not a crash", async () => {
  const h = harness();
  await h.linked();
  h.telegram.downloadError = "telegram said no";

  await h.sendVoice(4, "voice-4");

  assertEquals(h.routerCalls.length, 0);
  assert(h.telegram.sent.map((m) => m.text).join("\n").includes("مقدرتش أسمع"), "told plainly");
});

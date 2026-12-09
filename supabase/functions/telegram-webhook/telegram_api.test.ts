import { TelegramApiError, TelegramClient } from "./telegram_api.ts";
import { assert, assertEquals, assertNotIncludes } from "./test_support.ts";

const TOKEN = "123456:AAH-secret-token";

interface Call {
  url: string;
  body: Record<string, unknown>;
}

function makeClient(
  options: {
    responses?: (call: Call, index: number) => Response | Error;
    now?: () => number;
  } = {},
) {
  const calls: Call[] = [];
  const sleeps: number[] = [];
  let clock = 1_000_000;
  const now = options.now ?? (() => clock);
  const client = new TelegramClient({
    apiBase: "https://api.telegram.org",
    token: TOKEN,
    now,
    sleep: (ms: number) => {
      sleeps.push(ms);
      clock += ms;
      return Promise.resolve();
    },
    fetchImpl: (url, init) => {
      const body = init?.body
        ? JSON.parse(String(init.body)) as Record<string, unknown>
        : {};
      const call = { url, body };
      calls.push(call);
      const custom = options.responses?.(call, calls.length - 1);
      if (custom instanceof Error) return Promise.reject(custom);
      if (custom) return Promise.resolve(custom);
      return Promise.resolve(
        new Response(
          JSON.stringify({ ok: true, result: { message_id: calls.length } }),
          { status: 200 },
        ),
      );
    },
  });
  return { client, calls, sleeps };
}

Deno.test("a short answer is one sendMessage with HTML parse mode", async () => {
  const { client, calls } = makeClient();
  await client.sendText(42, "**مهم**");
  assertEquals(calls.length, 1);
  assertEquals(calls[0].body.chat_id, 42);
  assertEquals(calls[0].body.parse_mode, "HTML");
  assertEquals(calls[0].body.text, "<b>مهم</b>");
});

Deno.test("a long answer becomes several messages, each within the limit", async () => {
  const { client, calls } = makeClient();
  const long = Array.from(
    { length: 500 },
    (_, index) => `سطر رقم ${index} في الرد الطويل.`,
  ).join("\n");
  await client.sendText(42, long);
  assert(calls.length > 1, "expected the answer to be split");
  for (const call of calls) {
    assert(
      String(call.body.text).length <= 4096,
      "a chunk exceeded 4096 characters",
    );
  }
});

Deno.test("one message per second per chat", async () => {
  const { client, calls, sleeps } = makeClient();
  const long = Array.from(
    { length: 400 },
    (_, index) => `سطر رقم ${index} في الرد الطويل اللي بيتقسم على كذا رسالة.`,
  ).join("\n");
  await client.sendText(42, long);
  assert(calls.length >= 2, "expected several messages");
  assertEquals(sleeps.length, calls.length - 1);
  for (const wait of sleeps) {
    assert(wait >= 1000, `waited only ${wait}ms between messages`);
  }
});

Deno.test("a second chat is not slowed down by the first", async () => {
  const { client, sleeps } = makeClient();
  await client.sendText(1, "أول رسالة");
  await client.sendText(2, "رسالة في شات تاني");
  assertEquals(sleeps.length, 0);
});

Deno.test("a 429 is waited out and retried once", async () => {
  const { client, calls, sleeps } = makeClient({
    responses: (_call, index) =>
      index === 0
        ? new Response(
          JSON.stringify({
            ok: false,
            error_code: 429,
            description: "Too Many Requests: retry after 2",
            parameters: { retry_after: 2 },
          }),
          { status: 429 },
        )
        : new Response(
          JSON.stringify({ ok: true, result: { message_id: 9 } }),
          { status: 200 },
        ),
  });
  await client.sendText(42, "رسالة");
  assertEquals(calls.length, 2);
  assert(
    sleeps.some((wait) => wait >= 2000),
    "expected to wait out the retry_after",
  );
});

Deno.test("an unparseable entity is resent as plain text", async () => {
  const { client, calls } = makeClient({
    responses: (_call, index) =>
      index === 0
        ? new Response(
          JSON.stringify({
            ok: false,
            error_code: 400,
            description:
              "Bad Request: can't parse entities: unexpected end tag",
          }),
          { status: 400 },
        )
        : new Response(
          JSON.stringify({ ok: true, result: { message_id: 3 } }),
          { status: 200 },
        ),
  });
  await client.sendText(42, "**مهم**");
  assertEquals(calls.length, 2);
  assertEquals(calls[1].body.parse_mode, undefined);
  assertEquals(calls[1].body.text, "**مهم**");
});

Deno.test("the token never appears in an error message", async () => {
  const { client } = makeClient({
    responses: () =>
      new Error(
        `connect ECONNREFUSED https://api.telegram.org/bot${TOKEN}/sendMessage`,
      ),
  });
  try {
    await client.sendText(42, "رسالة");
    throw new Error("expected the send to fail");
  } catch (error) {
    assert(error instanceof TelegramApiError, "expected a TelegramApiError");
    assertNotIncludes(error.message, TOKEN);
  }
});

Deno.test("an inbound file over 20 MB is refused before it is downloaded", async () => {
  const { client } = makeClient({
    responses: () =>
      new Response(
        JSON.stringify({
          ok: true,
          result: { file_path: "documents/x.pdf", file_size: 25 * 1024 * 1024 },
        }),
        { status: 200 },
      ),
  });
  const result = await client.downloadFile("file-1");
  assertEquals(result, { ok: false, error: "too_large" });
});

Deno.test("a file inside the limit is returned as bytes", async () => {
  const client = new TelegramClient({
    apiBase: "https://api.telegram.org",
    token: TOKEN,
    fetchImpl: (url) => {
      if (url.endsWith("/getFile")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ok: true,
              result: { file_path: "documents/a.txt", file_size: 5 },
            }),
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(new Response("hello", { status: 200 }));
    },
  });
  const result = await client.downloadFile("file-1");
  assert(result.ok, "expected the download to succeed");
  if (result.ok) {
    assertEquals(new TextDecoder().decode(result.file.bytes), "hello");
  }
});

Deno.test("an inline button is attached to the last message only", async () => {
  const { client, calls } = makeClient();
  const long = Array.from(
    { length: 400 },
    (_, index) => `سطر رقم ${index} في الرد الطويل اللي بيتقسم على كذا رسالة.`,
  ).join("\n");
  await client.sendText(42, long, {
    buttons: [{ text: "افتح", url: "https://example.com/link" }],
  });
  assert(calls.length >= 2, "expected several messages");
  assertEquals(calls[0].body.reply_markup, undefined);
  assertEquals(calls.at(-1)!.body.reply_markup, {
    inline_keyboard: [[{ text: "افتح", url: "https://example.com/link" }]],
  });
});

// The path, end to end: a provider call that fails must not hand back the key that made it.
//
// redact.test.ts proves the redactor. This proves the wiring, which is the part that was missing:
// a failing adapter call, a response body that echoes the request, and a transport failure that
// carries the URL. Both used to be able to put the key into a thrown error.
import { assert, assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { GoogleAIAdapter } from "./google_ai_adapter.ts";
import { OpenAIAdapter } from "./openai_adapter.ts";

const KEY = "AIzaSyD-EXAMPLEKEYVALUE0123456789abcdef";

function google() {
  return new GoogleAIAdapter({
    apiKey: KEY,
    baseUrl: "https://generativelanguage.test/v1beta",
    model: "gemini-2.0-flash",
    timeoutMs: 1000,
  });
}

function openai() {
  return new OpenAIAdapter({
    apiKey: KEY,
    baseUrl: "https://api.openai.test/v1",
    model: "gpt-test",
    timeoutMs: 1000,
  });
}

async function withFetch<T>(stub: (url: string, init?: RequestInit) => Promise<Response>, run: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) =>
    stub(String(input), init)) as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
}

Deno.test("a provider that echoes the request in its error body does not leak the key", async () => {
  await withFetch(
    async (url) => new Response(`{"error":{"message":"invalid key in request: ${url}"}}`, { status: 401 }),
    async () => {
      const error = await assertRejects(() => google().chatStream([{ role: "user", content: "hi" }]));
      const message = (error as Error).message;
      assertEquals(message.includes(KEY), false, message);
      assert(message.includes("[redacted]"), message);
      assert(message.includes("Google AI API error: 401"), message);
    },
  );
});

Deno.test("a transport failure that quotes the URL does not leak the key", async () => {
  await withFetch(
    async (url) => {
      throw new TypeError(`error sending request for url (${url})`);
    },
    async () => {
      const error = await assertRejects(() => google().chatStream([{ role: "user", content: "hi" }]));
      const message = (error as Error).message;
      assertEquals(message.includes(KEY), false, message);
      assert(message.includes("[redacted]"), message);
    },
  );
});

Deno.test("a health check that fails at the transport layer reports no key", async () => {
  await withFetch(
    async (url) => {
      throw new TypeError(`error sending request for url (${url})`);
    },
    async () => {
      const result = await google().checkHealth();
      assertEquals(result.healthy, false);
      assertEquals(String(result.error).includes(KEY), false, String(result.error));
    },
  );
});

Deno.test("the fix is in the class, not in one adapter: a header-auth provider is covered too", async () => {
  await withFetch(
    async () =>
      new Response(`{"error":{"message":"Incorrect API key provided: ${KEY}"}}`, { status: 401 }),
    async () => {
      const error = await assertRejects(() => openai().chatStream([{ role: "user", content: "hi" }]));
      const message = (error as Error).message;
      assertEquals(message.includes(KEY), false, message);
      assert(message.includes("[redacted]"), message);
      assert(message.includes("OpenAI API error: 401"), message);
    },
  );
});

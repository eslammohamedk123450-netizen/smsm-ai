// The rule these tests protect: a provider error message must never carry the key that made it.
import { assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { redactSecrets, redactUrl } from "./redact.ts";

const KEY = "AIzaSyD-EXAMPLEKEYVALUE0123456789abcdef";

Deno.test("removes the key it was told about, wherever it appears", () => {
  const message = `error sending request for url (https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${KEY})`;
  const redacted = redactSecrets(message, KEY);
  assertEquals(redacted.includes(KEY), false);
  assertStringIncludes(redacted, "[redacted]");
  assertStringIncludes(redacted, "generativelanguage.googleapis.com");
});

Deno.test("removes a url-encoded copy of the key", () => {
  const awkward = "sk-abc+def/ghi=1234567890";
  const redacted = redactSecrets(`url?key=${encodeURIComponent(awkward)}`, awkward);
  assertEquals(redacted.includes(awkward), false);
  assertEquals(redacted.includes(encodeURIComponent(awkward)), false);
});

Deno.test("removes a key it was not told about, by its shape", () => {
  for (const value of ["sk-proj-abcdefgh12345678", "sntrys_abcdefgh12345678", "github_pat_11ABCDEFG0123456789", "AIzaSyABCDEFGHIJKLMNOP"]) {
    const redacted = redactSecrets(`provider said: ${value} is invalid`);
    assertEquals(redacted.includes(value), false, value);
  }
});

Deno.test("keeps the rest of the sentence readable", () => {
  const redacted = redactSecrets("Google AI API error: 429 quota exceeded for project 123", KEY);
  assertStringIncludes(redacted, "429 quota exceeded for project 123");
});

Deno.test("a short key is not treated as a needle", () => {
  // "abc" would otherwise mangle every word containing it.
  assertEquals(redactSecrets("abc is not a secret here", "abc"), "abc is not a secret here");
});

Deno.test("urls are redacted the same way", () => {
  const redacted = redactUrl(`https://api.example.com/v1/models?key=${KEY}&alt=sse`, KEY);
  assertStringIncludes(redacted, "alt=sse");
  assertEquals(redacted.includes(KEY), false);
});

Deno.test("a bearer header echoed by a proxy is removed", () => {
  const redacted = redactSecrets("upstream said: Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345");
  assertEquals(redacted.includes("abcdefghijklmnopqrstuvwxyz012345"), false);
});

Deno.test("very long messages are cut, so a body cannot flood a tool result", () => {
  const redacted = redactSecrets("x".repeat(2000), KEY);
  assertEquals(redacted.length <= 501, true);
});

// ---------------------------------------------------------------------------------------------
// The wiring, not just the function. A redactor that returns clean text and is not called is a
// function nobody uses, and the log line is the exit that has no other guard in front of it.
// ---------------------------------------------------------------------------------------------
import { providerFailureText } from "./redact.ts";

const LIVE_KEY = "AIzaSyD-EXAMPLEKEYVALUE0123456789abcdef";

Deno.test("the thrown provider error carries no key, in the shape the log line writes", () => {
  // The body a provider returns when it refuses, quoting the request URL with the key in it.
  const body = JSON.stringify({
    error: {
      code: 400,
      message: `API key not valid. Request: https://generativelanguage.googleapis.com/v1beta/models/x:generateContent?key=${LIVE_KEY}`,
      status: "INVALID_ARGUMENT",
    },
  });
  const text = providerFailureText(400, body, LIVE_KEY, "json");
  assertEquals(text.includes(LIVE_KEY), false, "the key is not in the error");
  assertStringIncludes(text, "[redacted]");
  assertStringIncludes(text, "provider_http_400");

  // The log exit: the same string, in the line a lane would write.
  const line = JSON.stringify({ fn: "ai-router", provider_error: text });
  assertEquals(line.includes(LIVE_KEY), false, "the key is not in the log line");
  assertStringIncludes(line, "[redacted]");
});

Deno.test("a provider that echoes a key it was not asked about is still redacted by shape", () => {
  const text = providerFailureText(500, "upstream said: sk-proj-abcdefgh12345678 is invalid", null);
  assertEquals(text.includes("sk-proj-abcdefgh12345678"), false);
  assertStringIncludes(text, "[redacted]");
});

Deno.test("an error with no body keeps the status and the shape of the sentence", () => {
  const text = providerFailureText(503, "", LIVE_KEY, "none");
  assertEquals(text, "provider_http_503");
});

Deno.test("the throw site builds its message through the redactor, not beside it", async () => {
  // A wiring test, because the function tests above pass whether or not anything calls them.
  const source = await Deno.readTextFile(new URL("../ai-router/index.ts", import.meta.url));
  assertStringIncludes(source, "providerFailureText(response?.status ?? 0, body, candidate.apiKey");
  assertEquals(source.includes("body.slice(0, 300)"), false, "the raw body is not put into an error anywhere");
});

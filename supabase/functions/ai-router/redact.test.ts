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

import { assertEquals } from "jsr:@std/assert@1";
import { providerErrorSummary } from "./provider_error.ts";

Deno.test("a JSON refusal gives the provider's message, not the whole payload", () => {
  const body = JSON.stringify({
    error: { code: 429, message: "Quota exceeded for quota metric 'Generate requests per minute'", status: "RESOURCE_EXHAUSTED" },
  });
  assertEquals(
    providerErrorSummary(body),
    "Quota exceeded for quota metric 'Generate requests per minute'",
  );
});

Deno.test("a plain-text refusal is kept whole and collapsed to one line", () => {
  assertEquals(providerErrorSummary("upstream\n  timeout   while reading"), "upstream timeout while reading");
});

Deno.test("keys are redacted before anything is shown", () => {
  const body = JSON.stringify({ error: { message: "bad key AIzaSyD-1234567890abcdef and sk-live-abcdef123456" } });
  const summary = providerErrorSummary(body);
  assertEquals(summary.includes("AIzaSyD"), false);
  assertEquals(summary.includes("sk-live"), false);
  assertEquals(summary.includes("[redacted]"), true);
});

Deno.test("an empty body is empty, so the caller can say nothing at all", () => {
  assertEquals(providerErrorSummary(""), "");
  assertEquals(providerErrorSummary("   "), "");
});

Deno.test("a very long message is cut at the limit, not mid-word soup", () => {
  const summary = providerErrorSummary("x".repeat(900), 120);
  assertEquals(summary.length, 120);
});

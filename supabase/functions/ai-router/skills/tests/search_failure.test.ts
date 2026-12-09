import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { describeSearchFailure } from "../families/research.ts";
import { runSkill } from "../runner.ts";
import { stubCtx } from "./_stub.ts";

Deno.test("research.deep_search: missing key, refused key and unreachable are three different sentences that name the service", () => {
  const missing = describeSearchFailure(new Error("tavily_key_missing"));
  const refused = describeSearchFailure(new Error("tavily_http_401"));
  const limited = describeSearchFailure(new Error("tavily_http_429"));
  const down = describeSearchFailure(new TypeError("fetch failed"));
  assertEquals([missing.code, refused.code, limited.code, down.code], ["provider_key_missing", "provider_refused", "provider_refused", "provider_unreachable"]);
  // No vendor name may reach a person: the sentences say what happened and what to do next.
  for (const item of [missing, refused, limited, down]) {
    assert(item.words.includes("خدمة البحث"), item.words);
    assertEquals(/tavily|firecrawl|openai|gemini|claude|groq|deepseek/i.test(item.words), false, item.words);
  }
  assert(refused.words.includes("رفضت المفتاح"));
  assert(limited.words.includes("الحد المسموح"));
  assertEquals(/\d{3}/.test(missing.words + refused.words + limited.words + down.words), false, "an internal status code reached the person");
  assertEquals(new Set([missing.words, refused.words, limited.words, down.words]).size, 4);
});

Deno.test("research.deep_search: through the dispatcher, a refused key is reported as refused, not as a missing key", async () => {
  const { ctx } = stubCtx();
  const original = globalThis.fetch;
  globalThis.fetch = (() => Promise.resolve(new Response("{}", { status: 401 }))) as typeof fetch;
  const previous = Deno.env.get("TAVILY_API_KEY");
  Deno.env.set("TAVILY_API_KEY", "test-only-not-a-real-key");
  try {
    const result = await runSkill("research.deep_search", { query: "فوائد المشي الصباحي للقلب" }, ctx);
    assertEquals(result.ok, false);
    assertEquals(result.refused, "provider_refused");
    assert(!result.text.includes("test-only-not-a-real-key"));
    // The same guard the four sentences above get: this path may not name a vendor either, and no
    // internal status code reaches the person.
    assertEquals(/tavily|firecrawl|openai|gemini|claude|groq|deepseek/i.test(result.text), false, result.text);
    assertEquals(/\d{3}/.test(result.text), false, `an internal status code reached the person: ${result.text}`);
  } finally {
    globalThis.fetch = original;
    if (previous === undefined) Deno.env.delete("TAVILY_API_KEY"); else Deno.env.set("TAVILY_API_KEY", previous);
  }
});

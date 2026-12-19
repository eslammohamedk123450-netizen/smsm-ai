// The query a search gets is the subject, not the question's own words.
//
// Measured 19 Dec: «الدولار بكام النهاردة» was sent as written, and all five rows that came back were
// titled «بكام النهاردة؟.. سعر الدولار اليوم ...» from March, April and November. The search matched
// the question as a title.

import { assertEquals } from "jsr:@std/assert@1";
import { normalizeSearchQuery } from "../../_shared/search_intent.ts";

Deno.test("the sentence that measured this becomes the words a search index holds", () => {
  assertEquals(normalizeSearchQuery("الدولار بكام النهاردة"), "سعر الدولار اليوم");
  assertEquals(normalizeSearchQuery("الدولار بكام النهاردة؟"), "سعر الدولار اليوم");
  assertEquals(normalizeSearchQuery("سعر الدولار النهاردة إيه"), "سعر الدولار اليوم");
});

Deno.test("a question that is not about a price keeps its words", () => {
  assertEquals(normalizeSearchQuery("مين رئيس فرنسا"), "مين رئيس فرنسا");
  assertEquals(normalizeSearchQuery("أخبار الذكاء الاصطناعي"), "أخبار الذكاء الاصطناعي");
});

Deno.test("a sentence of nothing but question words keeps its original words", () => {
  assertEquals(normalizeSearchQuery("بكام؟"), "بكام");
  assertEquals(normalizeSearchQuery(""), "");
});

Deno.test("the router sends the normalized query, on both paths that search", async () => {
  const ROUTER = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  const uses = ROUTER.split("normalizeSearchQuery(stripVoiceMarker(latestUserMessage))").length - 1;
  assertEquals(uses, 2, `the search is sent the raw sentence on ${2 - uses} path(s)`);
});

Deno.test("a search that ran leaves a row named web.search", async () => {
  const ROUTER = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  assertEquals(ROUTER.includes('tool_name: "web.search"'), true, "the search that ran is not recorded as a tool call");
});

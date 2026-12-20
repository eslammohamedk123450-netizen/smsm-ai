// "Served and backed" has to mean something reached the person.
//
// Measured 20 Dec: an iPhone price question reached the person as six sources and no sentence. The
// guards called it served and backed because the figures were in the rows; nothing asked whether the
// reply said anything.

import { assertEquals } from "jsr:@std/assert@1";
import { hasWordsAfterSources, withoutSourcesBlock } from "./sources_line.ts";

const SOURCES_ONLY = `المصادر:
- اليوم السابع — https://www.youm7.com/story/1 (2026-12-20)
- المصري اليوم — https://www.almasryalyoum.com/news/2 (2026-12-20)`;

Deno.test("a reply that is only a sources list says nothing", () => {
  assertEquals(hasWordsAfterSources(SOURCES_ONLY), false, "a sources list counted as an answer");
  assertEquals(withoutSourcesBlock(SOURCES_ONLY), "", "the block was not removed");
});

Deno.test("a reply with a sentence and sources says something", () => {
  const answer = `سعر الدولار النهاردة ٥٤.٠٥ جنيه للشراء حسب البنك الأهلي.\n\n${SOURCES_ONLY}`;
  assertEquals(hasWordsAfterSources(answer), true, "a real answer was called empty");
  assertEquals(withoutSourcesBlock(answer).startsWith("سعر الدولار"), true);
});

Deno.test("a reply with no sources block at all is judged on its own words", () => {
  assertEquals(hasWordsAfterSources("هو ده الرد، وفيه كلام واضح."), true);
  assertEquals(hasWordsAfterSources("- https://example.com/a\n- https://example.com/b"), false);
});

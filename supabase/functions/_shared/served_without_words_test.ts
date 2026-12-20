// "Served and backed" has to mean something reached the person.
//
// Measured 20 Dec: an iPhone price question reached the person as six sources and no sentence. The
// guards called it served and backed because the figures were in the rows; nothing asked whether the
// reply said anything.
//
// Then the first rule - eight letters after the urls are gone - was passed by that same reply, because
// six numbered rows of titles leave their titles behind. The owner's correction: a numbered title or a
// list of links is not a sentence.

import { assertEquals } from "jsr:@std/assert@1";
import { hasWordsAfterSources, withoutSourcesBlock } from "./sources_line.ts";

const SOURCES_ONLY = `المصادر:
- اليوم السابع — https://www.youm7.com/story/1 (2026-12-20)
- المصري اليوم — https://www.almasryalyoum.com/news/2 (2026-12-20)`;

// The live shape: six numbered rows, each a title and a link, and no sentence anywhere.
const SIX_ROWS = [
  "1. اليوم السابع — https://www.youm7.com/story/1 (2026-12-20)",
  "2. المصري اليوم — https://www.almasryalyoum.com/news/2 (2026-12-20)",
  "3. الشروق — https://www.shorouknews.com/news/3 (2026-12-20)",
  "4. الوطن — https://www.elwatannews.com/news/4 (2026-12-20)",
  "5. اليوم السابع — https://www.youm7.com/story/5 (2026-12-20)",
  "6. المصري اليوم — https://www.almasryalyoum.com/news/6 (2026-12-20)",
].join("\n");

Deno.test("a reply that is only a sources list says nothing", () => {
  assertEquals(hasWordsAfterSources(SOURCES_ONLY), false, "a sources list counted as an answer");
  assertEquals(withoutSourcesBlock(SOURCES_ONLY), "", "the block was not removed");
});

Deno.test("six numbered rows of titles and links are not a sentence", () => {
  assertEquals(hasWordsAfterSources(SIX_ROWS), false, "a numbered list of titles counted as an answer");
  assertEquals(hasWordsAfterSources(`المصادر:\n${SIX_ROWS}`), false, "a numbered list under a header counted as an answer");
});

Deno.test("a reply with a sentence and sources says something", () => {
  const answer = `سعر الدولار النهاردة ٥٤.٠٥ جنيه للشراء حسب البنك الأهلي.\n\n${SOURCES_ONLY}`;
  assertEquals(hasWordsAfterSources(answer), true, "a real answer was called empty");
  assertEquals(withoutSourcesBlock(answer).startsWith("سعر الدولار"), true);
});

Deno.test("a sentence beside a numbered row is still a sentence", () => {
  const answer = `سعر الدولار النهاردة ٥٤.٠٥ جنيه للشراء حسب البنك الأهلي.\n\n${SIX_ROWS}`;
  assertEquals(hasWordsAfterSources(answer), true, "a real answer under a numbered list was called empty");
});

Deno.test("a reply with no sources block at all is judged on its own words", () => {
  assertEquals(hasWordsAfterSources("هو ده الرد، وفيه كلام واضح."), true);
  assertEquals(hasWordsAfterSources("- https://example.com/a\n- https://example.com/b"), false);
  // One figure on its own is a value, not a sentence.
  assertEquals(hasWordsAfterSources("54.05"), false);
});

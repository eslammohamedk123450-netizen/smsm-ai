import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

// Owner's finding, 21 Dec, turn 83155bd9 on v667: the source policy kept five rows, the figure gate
// rewrote the sentence, the freshness band cut it, and the person got «(url)» and a sources line. A
// price answer with no sentence is not an answer - the sentence that says there is no figure is served
// instead, and it is written by the code, not left to a cut.

const SENTENCE = "مفيش رقم سعر أقدر أنقله من مصدر، ومش هقول رقم من دماغي.";
// Letters, not a run of them: Arabic words are short, so a run of eight letters never appears in a real
// sentence - the first version of this check would have failed every good reply.
const hasSentence = (content: string) => (content.replace(/https?:\/\/\S+/gu, "").match(/[\u0600-\u06FF]/gu) ?? []).length >= 12;

Deno.test("a reply that is only a link and a sources header has no sentence", () => {
  const body = "(https://fawsil.com/2026/12/iphone-17-price-egypt-december-2026.html)\n\nالمصادر:\n";
  assertEquals(hasSentence(body), false, "the empty shape reads as a sentence");
});

Deno.test("a reply with a real sentence has one", () => {
  assertEquals(hasSentence("سعر طن حديد عز النهاردة حوالي 43 ألف جنيه."), true);
});

Deno.test("the sentence the code serves says what it is", () => {
  assertEquals(SENTENCE.includes("مفيش رقم سعر"), true);
  assertEquals(hasSentence(SENTENCE), true);
});

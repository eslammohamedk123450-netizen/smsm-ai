import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { priceDateSentenceFor } from "./minimal_chat.ts";

// The same v607 turn, on the door people actually ask from: «الدولار بكام النهاردة» answered from a page
// dated 2026-09-30. The router's digest has dated it since the window landed; this door had no sentence, so
// the same question could be dated on one door and undated on the other.

const NOW = new Date("2026-12-20T09:00:00Z");

Deno.test("the chat door dates an old currency price too", () => {
  const sentence = priceDateSentenceFor([{ published: "2026-09-30" }], "الدولار بكام النهاردة؟", NOW);
  assert(sentence !== null, "the chat door said nothing about the date");
  assert(sentence!.includes("2026-09-30"), sentence!);
  assert(sentence!.includes("مش النهاردة"), sentence!);
});

Deno.test("a provider's own date shape is read, not skipped", () => {
  // Tavily returns «Fri, 18 Dec 2026 20:53:13 GMT», and a reader that only accepts YYYY-MM-DD sees nothing.
  const sentence = priceDateSentenceFor([{ published: "Fri, 30 Oct 2026 20:53:13 GMT" }], "الدولار بكام النهاردة؟", NOW);
  assert(sentence !== null, "an RFC-822 date was not read");
  assert(sentence!.includes("2026-10-30"), sentence!);
  // And a shape the reader cannot read is not silently counted as today: it is no date at all.
  assertEquals(priceDateSentenceFor([{ published: "30 اكتوبر" }], "الدولار بكام النهاردة؟", NOW), null);
});

Deno.test("a fresh price says nothing, and twenty days is fine for iron", () => {
  assertEquals(priceDateSentenceFor([{ published: "2026-12-19" }], "الدولار بكام النهاردة؟", NOW), null);
  assertEquals(priceDateSentenceFor([{ published: "2026-11-30" }], "سعر الحديد النهاردة؟", NOW), null);
});

Deno.test("an announced price carries no age, and a non-price question gets no sentence", () => {
  assertEquals(priceDateSentenceFor([{ published: "2024-06-01" }], "أنبوبة البوتاجاز بكام؟", NOW), null);
  assertEquals(priceDateSentenceFor([{ published: "2026-09-30" }], "إيه آخر الأخبار؟", NOW), null);
});

Deno.test("no dated row means no sentence, and no invented date", () => {
  assertEquals(priceDateSentenceFor([{ published: "" }, {}], "الدولار بكام النهاردة؟", NOW), null);
  assertEquals(priceDateSentenceFor([], "الدولار بكام النهاردة؟", NOW), null);
});

Deno.test("the newest dated row is the one the sentence names", () => {
  const sentence = priceDateSentenceFor(
    [{ published: "2026-09-30" }, { published: "2026-11-15" }, { published: "" }],
    "الدولار بكام النهاردة؟",
    NOW,
  );
  assert(sentence !== null, "three old rows and no sentence");
  assert(sentence!.includes("2026-11-15"), sentence!);
});

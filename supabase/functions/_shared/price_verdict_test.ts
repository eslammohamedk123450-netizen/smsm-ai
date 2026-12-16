import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildEgyptGrounding } from "./egypt_grounding.ts";
import { priceVerdict, withPriceVerdict } from "./price_verdict.ts";

// What a price answer owes, decided from the rows and the clock.
//
// Two live failures, one morning apart, on «الدولار بكام النهاردة؟»:
//   - five real links dated 2024-09 to 2026-11-29 and no number at all, because the price search came back
//     empty, the block returned null, and the turn fell through to the general search;
//   - a number from a shop with no link.
// Both are a fact in the answer with nothing behind it a person can open. The verdict below is one of
// three statements about the rows, and it never reads his words: by the time it runs, the price block
// exists, which only happens when the turn was already classified as a price ask.

const TODAY = "2026-12-16";
const NO_HITS = () => Promise.resolve(new Response(JSON.stringify({ results: [] }), { status: 200 }));

Deno.test("a price question whose search came back empty still gets a block, and it forbids a number", async () => {
  const grounding = await buildEgyptGrounding({ text: "الدولار بكام النهاردة؟", tavilyKey: "k", now: new Date("2026-12-16T09:00:00Z"), fetchImpl: NO_HITS });
  assert(grounding, "the block exists instead of null - this is the line that used to skip the honest sentence");
  assertEquals(grounding!.kind, "price");
  assertEquals(grounding!.rows, []);
  assert(grounding!.block.includes("معرفتش أوصل لسعر حي دلوقتي"), grounding!.block);
  assert(grounding!.block.includes("متقولش رقم ولا مدى"), grounding!.block);
});

Deno.test("no row carried a price: the answer says so and states no number", () => {
  const verdict = priceVerdict({ kind: "price", rows: [] }, TODAY);
  assertEquals(verdict.reason, "no_rows");
  const applied = withPriceVerdict("الأسعار دي ممكن تختلف من بنك لآخر وبتتحدث يوميًا.", verdict);
  assert(applied.changed, "the sentence was not added");
  assert(applied.text.includes("مالقيتش سعر حي أقدر أنقله، فمش هقولك رقم."), applied.text);
});

Deno.test("a price row that is not today's is never presented as today's", () => {
  const verdict = priceVerdict({ kind: "price", rows: [{ url: "https://www.youm7.com/x", title: "سعر الدولار", published: "2026-11-29" }] }, TODAY);
  assertEquals(verdict.reason, "stale");
  assert(verdict.sentence!.includes("2026-11-29"), verdict.sentence!);
  assert(verdict.sentence!.includes("مش النهاردة"), verdict.sentence!);
});

Deno.test("a price row with no date cannot be called today's either", () => {
  const verdict = priceVerdict({ kind: "price", rows: [{ url: "https://www.youm7.com/x", title: "سعر الدولار", published: "" }] }, TODAY);
  assertEquals(verdict.reason, "stale");
  assert(verdict.sentence!.includes("من غير تاريخ"), verdict.sentence!);
});

Deno.test("today's price in hand adds nothing", () => {
  const verdict = priceVerdict({ kind: "price", rows: [{ url: "https://www.cbe.org.eg/x", title: "سعر الدولار", published: TODAY }] }, TODAY);
  assertEquals(verdict.reason, "fresh");
  assertEquals(verdict.sentence, null);
  assertEquals(withPriceVerdict("الدولار 52.49 جنيه.", verdict).changed, false);
});

Deno.test("a turn that was not a price question is left alone", () => {
  const verdict = priceVerdict(null, TODAY);
  assertEquals(verdict.reason, "not_a_price");
  assertEquals(withPriceVerdict("أي كلام.", verdict).changed, false);
});

Deno.test("an answer that already says it is not today's is not told twice", () => {
  const verdict = priceVerdict({ kind: "price", rows: [{ url: "https://www.youm7.com/x", title: "سعر الدولار", published: "2026-11-29" }] }, TODAY);
  const applied = withPriceVerdict("الدولار كان 52.49 جنيه، بس ده مش النهاردة.", verdict);
  assertEquals(applied.changed, false);
});

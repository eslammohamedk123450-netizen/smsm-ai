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

Deno.test("a row dated after today is not today either", () => {
  // A provider typo that reads 2026-12-20 on the 16th must not license "today's price", and "after today"
  // is the one shape a `<` test waves through.
  const verdict = priceVerdict({ kind: "price", rows: [{ url: "https://www.youm7.com/x", title: "سعر الدولار", published: "2026-12-20" }] }, TODAY);
  assertEquals(verdict.reason, "stale");
  assert(verdict.sentence!.includes("2026-12-20"), verdict.sentence!);
});

Deno.test("the verdict removes the sentence that says today, it does not sit beside it", () => {
  // Measured: «الدولار 52.49 النهاردة.» shipped next to "the newest price I have is dated 29 November", so
  // the answer said today and not-today in one breath.
  const verdict = priceVerdict({ kind: "price", rows: [{ url: "https://www.youm7.com/x", title: "سعر الدولار", published: "2026-11-29" }] }, TODAY);
  const applied = withPriceVerdict("الدولار 52.49 جنيه النهاردة. ولو عايز أعرف أسعار تانية قوللي.", verdict);
  assert(applied.changed, "the sentence was not applied");
  // Her sentence is gone; the only "النهاردة" left is the one inside the verdict that denies it.
  assertEquals(applied.text.split("النهاردة").length - 1, 1, `the today claim survived: ${applied.text}`);
  assert(!applied.text.includes("52.49"), `the figure she stated with a today claim survived: ${applied.text}`);
  assert(applied.text.includes("أحدث سعر عندي بتاريخ 2026-11-29، مش النهاردة."), applied.text);
  assert(applied.text.includes("قوللي"), "the rest of her answer was thrown away with the claim");
});

Deno.test("with no priced row, a number she states is removed with its sentence", () => {
  const verdict = priceVerdict({ kind: "price", rows: [] }, TODAY);
  const applied = withPriceVerdict("الدولار النهاردة 52.49 جنيه. تحب أتابعلك؟", verdict);
  assert(!applied.text.includes("52.49"), `an unsupported number survived: ${applied.text}`);
  assert(applied.text.includes("مالقيتش سعر حي أقدر أنقله"), applied.text);
  assert(applied.text.includes("تحب أتابعلك"), applied.text);
});

Deno.test("a cut does not leave the answer opening on a connective whose sentence is gone", () => {
  // Measured by the reviewer: «النهاردة الأحد. والسعر 52.49.» shipped as «والسعر 52.49. أحدث سعر عندي...».
  // Nothing was cut mid-sentence, but the reply opened on a «و» whose partner had been removed, which reads
  // as a message that arrived truncated.
  const verdict = priceVerdict({ kind: "price", rows: [{ url: "https://www.youm7.com/x", title: "سعر الدولار", published: "2026-11-29" }] }, TODAY);
  const applied = withPriceVerdict("النهاردة الأحد. والسعر 52.49.", verdict);
  assertEquals(applied.text, "السعر 52.49. أحدث سعر عندي بتاريخ 2026-11-29، مش النهاردة.");
});

Deno.test("the same on the no-rows path", () => {
  // Measured by the reviewer: «السعر 52 جنيه. والبنوك بتحدث كل يوم.» shipped as «والبنوك بتحدث كل يوم. ...».
  const verdict = priceVerdict({ kind: "price", rows: [] }, TODAY);
  const applied = withPriceVerdict("السعر 52 جنيه. والبنوك بتحدث كل يوم.", verdict);
  assertEquals(applied.text, "البنوك بتحدث كل يوم. مالقيتش سعر حي أقدر أنقله، فمش هقولك رقم.");
});

Deno.test("a waw that is part of the word is not clipped, and an opening that stayed keeps its waw", () => {
  const stale = priceVerdict({ kind: "price", rows: [{ url: "https://www.youm7.com/x", title: "سعر الدولار", published: "2026-11-29" }] }, TODAY);
  const wordWaw = withPriceVerdict("النهاردة الأحد. واضح إن الأسعار بتختلف من بنك لبنك.", stale);
  assert(wordWaw.text.startsWith("واضح إن الأسعار"), `a word was clipped to repair a sentence: ${wordWaw.text}`);
  // The first sentence was not the one removed, so nothing is orphaned and nothing is dropped.
  const noRows = priceVerdict({ kind: "price", rows: [] }, TODAY);
  const keptOpening = withPriceVerdict("تحب أتابعلك؟ الدولار النهاردة 52 جنيه.", noRows);
  assert(keptOpening.text.startsWith("تحب أتابعلك؟"), keptOpening.text);
  assert(!keptOpening.text.includes("52"), `an unsupported number survived: ${keptOpening.text}`);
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

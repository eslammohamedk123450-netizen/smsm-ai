import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { claimsFreshWording, dateFreshSentences, resolveFreshnessClaim } from "./freshness.ts";

// The measurement this file exists for: v645, request 51df709b, «بنزين ٩٢ بكام النهاردة في مصر؟».
// The search returned a row, the policy kept it, the reviewer approved a draft that carried the price,
// and the freshness cut removed the whole sentence - the figure and its link with it - so the person
// read «الرقم ده مش متأكد منه: مصدره مش مرفق» about a number that was no longer in the reply.

const DRAFT = "سعر بنزين 92 النهاردة 15.25 جنيه. الرقم ده مش متأكد منه: مصدره مش مرفق، فخده كتقدير مش كرقم نهائي.";

Deno.test("a price figure a day old keeps its number and takes the source's date", () => {
  const claim = resolveFreshnessClaim({ content: DRAFT, sourceDate: "2026-12-20", ageDays: 1, priceQuestion: true });
  assertEquals(claim.outcome, "dated");
  assertEquals(claim.text.includes("15.25"), true, "the figure was lost, which is the defect this test exists for");
  assertEquals(claim.text.includes("2026-12-20"), true, "the sentence carries no date, so it still reads as today's");
  assertEquals(claimsFreshWording(claim.text), false, "the sentence still calls an old figure today's");
});

Deno.test("the same draft on a source a month old is withheld, not dated", () => {
  const claim = resolveFreshnessClaim({ content: DRAFT, sourceDate: "2026-11-01", ageDays: 50, priceQuestion: true });
  assertEquals(claim.outcome, "cut");
  assertEquals(claim.text.includes("15.25"), false);
});

Deno.test("a question that is not about a price keeps the cut", () => {
  // The rule is about a price figure: a procedure or a fact with a day window has no date to carry.
  const claim = resolveFreshnessClaim({ content: DRAFT, sourceDate: "2026-12-20", ageDays: 1, priceQuestion: false });
  assertEquals(claim.outcome, "cut");
});

Deno.test("the band between two days and a month keeps the cut until the owner rules on it", () => {
  const claim = resolveFreshnessClaim({ content: DRAFT, sourceDate: "2026-12-05", ageDays: 16, priceQuestion: true });
  assertEquals(claim.outcome, "cut");
});

Deno.test("a sentence with no fresh wording is not touched at all", () => {
  const clean = "سعر بنزين 92 بتاريخ 2026-12-20 هو 15.25 جنيه.";
  const claim = resolveFreshnessClaim({ content: clean, sourceDate: "2026-12-20", ageDays: 1, priceQuestion: true });
  assertEquals(claim.outcome, "clean");
  assertEquals(claim.text, clean);
});

Deno.test("the word inside another word is not a claim: Arabic has no word boundary", () => {
  // «اليومية» and «اليومين» contain «اليوم», and rewriting inside them edits a sentence for no reason.
  const said = "نشرة اليومية للأسعار. آخر اليومين كان 15.25 جنيه.";
  const dated = dateFreshSentences(said, "2026-12-20");
  assertEquals(dated.changed, false);
  assertEquals(dated.text, said);
});

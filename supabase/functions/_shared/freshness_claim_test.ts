import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { claimsFreshWording, dateFreshSentences, namesSourceDateInArabic, resolveFreshnessClaim, stripModelDates } from "./freshness.ts";

// The measurement this file exists for: v645, request 51df709b, «بنزين ٩٢ بكام النهاردة في مصر؟».
// The search returned a row, the policy kept it, the reviewer approved a draft that carried the price,
// and the freshness cut removed the whole sentence - the figure and its link with it - so the person
// read «الرقم ده مش متأكد منه: مصدره مش مرفق» about a number that was no longer in the reply.

const DRAFT = "سعر بنزين 92 النهاردة 15.25 جنيه. الرقم ده مش متأكد منه: مصدره مش مرفق، فخده كتقدير مش كرقم نهائي.";

Deno.test("a price figure a day old keeps its number and takes the source's date", () => {
  const claim = resolveFreshnessClaim({ content: DRAFT, sourceDate: "2026-12-20", ageDays: 1, priceQuestion: true });
  assertEquals(claim.outcome, "dated");
  assertEquals(claim.text.includes("15.25"), true, "the figure was lost, which is the defect this test exists for");
  assertEquals(claim.text.includes("٢٠ ديسمبر"), true, "the sentence carries no date, so it still reads as today's");
  assertEquals((claim.text.match(/ديسمبر/gu) ?? []).length, 1, "the date must be said once");
  assertEquals(claimsFreshWording(claim.text), false, "the sentence still calls an old figure today's");
});

Deno.test("the same draft on a source a month old is withheld, not dated", () => {
  const claim = resolveFreshnessClaim({ content: DRAFT, sourceDate: "2026-11-01", ageDays: 50, priceQuestion: true });
  assertEquals(claim.outcome, "withheld_old");
  assertEquals(claim.text.includes("15.25"), false);
});

Deno.test("a question that is not about a price keeps the cut", () => {
  // The rule is about a price figure: a procedure or a fact with a day window has no date to carry.
  const claim = resolveFreshnessClaim({ content: DRAFT, sourceDate: "2026-12-20", ageDays: 1, priceQuestion: false });
  assertEquals(claim.outcome, "cut");
});

Deno.test("the band between two days and a month dates the sentence too", () => {
  // Owner's ruling, 21 Dec: a date with the number is a complete fact, and the cut leaves the person
  // with no number at all.
  const claim = resolveFreshnessClaim({ content: DRAFT, sourceDate: "2026-12-05", ageDays: 16, priceQuestion: true });
  assertEquals(claim.outcome, "dated");
  assertEquals(claim.text.includes("15.25"), true);
});

Deno.test("the date is said once, in Arabic, and not added again when the sentence already has it", () => {
  const written = "سعر بنزين 92 بتاريخ 2026-12-20 هو 15.25 جنيه. الرقم مش متأكد منه.";
  const claim = resolveFreshnessClaim({ content: written, sourceDate: "2026-12-20", ageDays: 1, priceQuestion: true });
  // One writer: the ISO date goes, the day comes back once in Arabic, the figure stays.
  assertEquals(claim.text.includes("2026-12-20"), false);
  assertEquals((claim.text.match(/ديسمبر/gu) ?? []).length, 1);
  assertEquals(claim.text.includes("15.25"), true);
  const added = dateFreshSentences("سعر بنزين 92 النهاردة 15.25 جنيه.", "2026-12-20");
  assertEquals(added.text.includes("٢٠ ديسمبر"), true, "the date is not in the Arabic a person reads");
  assertEquals(added.text.includes("2026-12-20"), false, "an ISO date inside an Arabic sentence");
});

Deno.test("an ISO date in Arabic prose is stripped even when nothing else is wrong", () => {
  // The owner's rule is one writer for the date, so a draft that already names the day still loses the
  // machine form and gets the day in Arabic instead. The figure is what must not move.
  const clean = "سعر بنزين 92 بتاريخ 2026-12-20 هو 15.25 جنيه.";
  const claim = resolveFreshnessClaim({ content: clean, sourceDate: "2026-12-20", ageDays: 1, priceQuestion: true });
  assertEquals(claim.text.includes("2026-12-20"), false);
  assertEquals(claim.text.includes("15.25"), true);
  assertEquals(claim.text.includes("٢٠ ديسمبر"), true);
});

Deno.test("the word inside another word is not a claim: Arabic has no word boundary", () => {
  // «اليومية» and «اليومين» contain «اليوم», and rewriting inside them edits a sentence for no reason.
  const said = "نشرة اليومية للأسعار. آخر اليومين كان 15.25 جنيه.";
  assertEquals(stripModelDates(said), said);
});

Deno.test("the link guard fills the hole it makes: no empty parentheses reach the person", async () => {
  // v646, request 10acbf0d: «مقدرتش أتأكد من سعر بتاريخ ٢٠ ديسمبر ().» - the URL went and the frame
  // stayed, because stripEmptyParens runs earlier in the turn than the link guard.
  const { stripForeignLinks } = await import("./outbound_links.ts");
  const served = stripForeignLinks("مقدرتش أتأكد من سعر بتاريخ ٢٠ ديسمبر (https://example.com/x).", ["abc.supabase.co"]);
  assertEquals(served.includes("()"), false);
  assertEquals(served.includes("مقدرتش أتأكد"), true);
});

Deno.test("one date, from the source row: the model's date is stripped, not converted", () => {
  // Owner's ruling, 21 Dec: the date has one writer. The draft below is the shape the live reply had:
  // an ISO date, the word «النهاردة», an adjective, and the same day written twice.
  const draft = "أحدث سعر للحديد النهاردة ٤١٠٠ جنيه، بتاريخ 2026-12-20، وبرضه ٢٠ ديسمبر.";
  const dated = dateFreshSentences(draft, "2026-12-20", true);
  assertEquals(dated.text.includes("2026-12-20"), false, "an ISO date survived");
  assertEquals((dated.text.match(/ديسمبر/gu) ?? []).length, 1, "the day is said more than once");
  assertEquals(dated.text.includes("٢٠ ديسمبر"), true);
  assertEquals(dated.text.includes("٤١٠٠"), true, "the figure went with the date");
  assertEquals(claimsFreshWording(dated.text), false);
  assertEquals(dated.text.includes("أحدث"), false);
});

Deno.test("a source a month old never leaves the old figure wearing today", () => {
  // Owner's ruling, 21 Dec: the cut used to fall back to the original when it emptied the reply, so a
  // forty-day-old price shipped with «النهاردة» still on it. The fallback is gone.
  const only = "سعر الحديد النهاردة ٤١٠٠ جنيه.";
  const claim = resolveFreshnessClaim({ content: only, sourceDate: "2026-11-11", ageDays: 40, priceQuestion: true });
  assertEquals(claim.outcome, "withheld_old");
  assertEquals(claim.text.includes("٤١٠٠"), false, "an old figure is not served as today's");
  assertEquals(claim.text.includes("١١ نوفمبر"), true);
  assertEquals(claimsFreshWording(claim.text), false, "the honest sentence must not match the detector it replaces");
});

Deno.test("the answer's own Arabic date is a date: no second ISO line under it", () => {
  // v648, request c0e93e04: the reply carried «الرقم ده بتاريخ ٢٠ ديسمبر» and an ISO line was added
  // under it saying «مصدر التاريخ مش معروف» about the date printed in the same line.
  const served = "حديد عز 41,729 جنيهًا للطن. الرقم ده بتاريخ ٢٠ ديسمبر.";
  assertEquals(namesSourceDateInArabic(served, "2026-12-20"), true);
  assertEquals(namesSourceDateInArabic("سعر الحديد 41,729 جنيهًا.", "2026-12-20"), false);
});

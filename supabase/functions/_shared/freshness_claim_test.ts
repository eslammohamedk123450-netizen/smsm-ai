import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { claimsFreshWording, dateFreshSentences, numbersIn, resolveFreshnessClaim } from "./freshness.ts";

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
  assertEquals(claim.outcome, "clean");
  assertEquals(claim.text, written);
  const added = dateFreshSentences("سعر بنزين 92 النهاردة 15.25 جنيه.", "2026-12-20");
  assertEquals(added.text.includes("٢٠ ديسمبر"), true, "the date is not in the Arabic a person reads");
  assertEquals(added.text.includes("2026-12-20"), false, "an ISO date inside an Arabic sentence");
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
  // The words are untouched: what changes is the one date clause at the end, because the reply names
  // no day at all.
  assertEquals(dated.text.startsWith(said), true);
  assertEquals(dated.text, `${said} آخر سعر عندي بتاريخ ٢٠ ديسمبر.`);
});

Deno.test("the link guard fills the hole it makes: no empty parentheses reach the person", async () => {
  // v646, request 10acbf0d: «مقدرتش أتأكد من سعر بتاريخ ٢٠ ديسمبر ().» - the URL went and the frame
  // stayed, because stripEmptyParens runs earlier in the turn than the link guard.
  const { stripForeignLinks } = await import("./outbound_links.ts");
  const served = stripForeignLinks("مقدرتش أتأكد من سعر بتاريخ ٢٠ ديسمبر (https://example.com/x).", ["abc.supabase.co"]);
  assertEquals(served.includes("()"), false);
  assertEquals(served.includes("مقدرتش أتأكد"), true);
});

Deno.test("an adjective is replaced by a clause, an adverb by the date", () => {
  const adjective = dateFreshSentences("أحدث سعر للحديد ٤١٠٠ جنيه.", "2026-12-20");
  assertEquals(adjective.changed, true);
  assertEquals(adjective.text.includes("آخر سعر عندي بتاريخ ٢٠ ديسمبر"), true);
  assertEquals(adjective.text.includes("أحدث"), false);
  assertEquals(claimsFreshWording(adjective.text), false);
  const adverb = dateFreshSentences("سعر الحديد النهاردة ٤١٠٠ جنيه.", "2026-12-20");
  assertEquals(adverb.text.includes("بتاريخ ٢٠ ديسمبر"), true);
  assertEquals(adverb.text.includes("النهاردة"), false);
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

Deno.test("the whole reply, start to end: one date, no broken seam, no renamed paper", () => {
  // Owner's ruling, 21 Dec: the test is the full reply, not `includes`. «؟.» and a doubled space and
  // two dates in a row all pass `includes`, which is how fifty green tests shipped a broken reply.
  const draft = "النهاردة الإثنين 21 ديسمبر 2026، سعر جرام الذهب عيار 21 في مصر حوالي ٥٧٩٠ جنيه، حسب اليوم السابع. أحدث سعر عندي من المصري اليوم ٥٧٨٥ جنيه. الرقم ده مش متأكد منه: مصدره مش مرفق، فخده كتقدير مش كرقم نهائي.";
  const claim = resolveFreshnessClaim({ content: draft, sourceDate: "2026-12-20", ageDays: 1, priceQuestion: true });
  const expected = [
    "الإثنين 21 ديسمبر 2026، سعر جرام الذهب عيار 21 في مصر حوالي ٥٧٩٠ جنيه، حسب اليوم السابع.",
    "سعر عندي من المصري اليوم ٥٧٨٥ جنيه.",
    "الرقم ده مش متأكد منه: مصدره مش مرفق، فخده كتقدير مش كرقم نهائي.",
  ].join(" ");
  assertEquals(claim.text, expected);
  assertEquals(/[؟?!]\s*\./u.test(claim.text), false, "a full stop after a question mark");
  assertEquals(/  /u.test(claim.text), false, "a doubled space");
  assertEquals((claim.text.match(/ديسمبر/gu) ?? []).length, 1, "more than one date in the reply");
  assertEquals(claim.text.includes("اليوم السابع"), true, "the newspaper was renamed");
});

Deno.test("a figure written in Arabic-Indic digits finds its own row", () => {
  // The review's first finding, 21 Dec: `\d` does not match ٠-٩, so the figure matched no row and the
  // answer took the newest date in the pile - a seven-day-old price wearing today's date.
  const said = "سعر جرام الذهب عيار 21 حوالي ٥٧٩٠ جنيه.";
  assertEquals(numbersIn(said).includes("5790"), true);
});

Deno.test("the shape of the reply survives: a list and two paragraphs keep their lines", () => {
  // Owner's rule, 21 Dec: an edit inside a sentence never rebuilds the text around it. Joining the
  // sentences with a space turned a bulleted, paragraphed reply into one block.
  const draft = "النهاردة أسعار الحديد:\n\n- حديد عز: 41,729 جنيهًا للطن.\n- الحديد الاستثماري: 39,383 جنيهًا للطن.\n\nوالأرقام دي من بوابة الأسعار.";
  const claim = resolveFreshnessClaim({ content: draft, sourceDate: "2026-12-20", ageDays: 1, priceQuestion: true });
  // The sentence that claimed today goes with its own line; the structure around it stays: the bullets
  // are still bullets, the blank line between the list and the last paragraph is still a blank line,
  // and nothing was joined into one line.
  assertEquals(claim.text.includes("- حديد عز"), true, "the bullets went");
  assertEquals(claim.text.includes("\n\nوالأرقام"), true, "the paragraph break went");
  assertEquals(claim.text.split("\n").length >= 4, true, "the reply lost its lines");
  assertEquals(claimsFreshWording(claim.text), false);
});

Deno.test("the same reply gets the same verdict twice: no state carried between calls", () => {
  // Owner's finding, 21 Dec: a /g regex used with `.test()` advances `lastIndex`, so the second call in
  // the same isolate saw a different answer than the first. Nondeterminism is worse than a shape defect
  // because a stable test order hides it.
  const draft = "سعر الدولار النهاردة ٥٠٫٨٥ جنيه.";
  const first = resolveFreshnessClaim({ content: draft, sourceDate: "2026-12-20", ageDays: 1, priceQuestion: true });
  const second = resolveFreshnessClaim({ content: draft, sourceDate: "2026-12-20", ageDays: 1, priceQuestion: true });
  assertEquals(first.outcome, second.outcome);
  assertEquals(first.text, second.text);
});

Deno.test("the Arabic decimal separator is part of the figure", () => {
  // «٥٠٫٨٥» is 50.85, and the dollar price is written exactly that way. Normalising the digits and not
  // the separator left the figure matching no row.
  assertEquals(numbersIn("سعر الدولار ٥٠٫٨٥ جنيه").includes("50.85"), true);
});

Deno.test("a forty-day-old price written with «اليوم» is withheld, and the newspaper keeps its name", () => {
  // Owner's ruling, 21 Dec: «اليوم» counts as a claim so an old figure is withheld, and it is never
  // replaced, so «اليوم السابع» stays «اليوم السابع».
  const old = "سعر الحديد اليوم ٤١٠٠ جنيه.";
  const claim = resolveFreshnessClaim({ content: old, sourceDate: "2026-11-11", ageDays: 40, priceQuestion: true });
  assertEquals(claim.outcome, "withheld_old");
  assertEquals(claim.text.includes("٤١٠٠"), false);
  const paper = dateFreshSentences("حسب اليوم السابع، سعر الحديد ٤١٠٠ جنيه.", "2026-12-20", true);
  assertEquals(paper.text.includes("اليوم السابع"), true, "the newspaper was renamed");
});

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildFreshnessInstruction, daysBetween, dropOrphanedOpening } from "./freshness.ts";

const TODAY = "2026-12-09";

Deno.test("a week-old source forces the date into the sentence and forbids calling it today's", () => {
  const text = buildFreshnessInstruction({ date: "2026-12-01", clear: true }, TODAY);
  if (!text.includes("2026-12-01")) throw new Error("the evidence date must appear in the instruction");
  if (!text.includes("8 days before today")) throw new Error("the age must be stated");
  if (!text.includes("Do not describe the figure as today's")) throw new Error("must forbid today's wording");
  if (!text.includes("could not confirm today's figure")) throw new Error("must allow an honest admission");
});

Deno.test("today's source adds no caveat", () => {
  const text = buildFreshnessInstruction({ date: TODAY, clear: true }, TODAY);
  if (!text.includes("state the figure as today's")) throw new Error("today's figure may be called today's");
  if (text.includes("Do not describe the figure as today's")) throw new Error("no caveat belongs on fresh evidence");
  if (text.includes("could not confirm")) throw new Error("no refusal belongs on fresh evidence");
});

Deno.test("a numeric date carries its ambiguity into the instruction", () => {
  const text = buildFreshnessInstruction({ date: "2026-12-01", clear: false }, TODAY);
  if (!text.includes("could read as month/day")) throw new Error("numeric dates must be flagged as ambiguous");
});

Deno.test("undated evidence is not presented as today's", () => {
  const text = buildFreshnessInstruction(null, TODAY);
  if (!text.includes("did not state a date")) throw new Error("must say the sources are undated");
  if (!text.includes("Do not present any figure as today's")) throw new Error("must forbid today's wording");
});

Deno.test("one day old is singular and counts correctly across a month boundary", () => {
  if (daysBetween("2026-12-08", TODAY) !== 1) throw new Error("8 Dec to 9 Dec is one day");
  if (daysBetween("2026-11-30", TODAY) !== 9) throw new Error("30 Nov to 9 Dec is nine days");
  if (!buildFreshnessInstruction({ date: "2026-12-08", clear: true }, TODAY).includes("1 day before today")) throw new Error("singular day");
});

import { needsToolWork } from "./tool_need.ts";
import { claimsFreshWording, dateOfUsedRow, numbersIn, searchAnswerCoversNothing, stripFreshWordingSentences } from "./freshness.ts";

Deno.test("a provider that says its sources do not cover the question counts as an empty search", () => {
  if (!searchAnswerCoversNothing("The provided sources do not contain information regarding the dollar exchange rate in Egypt.")) throw new Error("english no-coverage answer must count as empty");
  if (!searchAnswerCoversNothing("المصادر المرفقة لا تتضمن أي معلومات عن سعر الدولار في مصر")) throw new Error("arabic no-coverage answer must count as empty");
  if (searchAnswerCoversNothing("سعر الدولار اليوم 53.95 للشراء و 54.09 للبيع")) throw new Error("a real answer is not empty");
  if (searchAnswerCoversNothing("")) throw new Error("an absent answer is not a coverage claim");
  if (searchAnswerCoversNothing(null)) throw new Error("null is not a coverage claim");
});

Deno.test("figures are picked out and dates or list numbers are not", () => {
  const figures = numbersIn("سعر الشراء 53.94 جنيه والبيع 54.0834 جنيه يوم 2026-12-09 وبند 1");
  if (!figures.includes("53.94")) throw new Error("53.94 must be a figure");
  if (!figures.includes("54.0834")) throw new Error("a decimal figure must be kept whole");
  if (figures.includes("2026")) throw new Error("a year must not count as a figure");
});

Deno.test("the clause date comes from the row the answer used, not the newest row in the pile", () => {
  const rows = [
    { text: "البنك المركزي أسعار الصرف 53.9434 54.0834", date: "2026-12-01", clear: false },
    { text: "خبر عن الأرز في إيطاليا", date: "2026-12-09", clear: true },
  ];
  const used = dateOfUsedRow("سعر الشراء 53.94 والبيع 54.08", rows);
  if (!used) throw new Error("a matching row must be found");
  if (used.date !== "2026-12-01") throw new Error("must use the row whose figures appear, not today's noise row");
});

Deno.test("no shared figure means no date to state", () => {
  const rows = [{ text: "خبر عن الأرز", date: "2026-12-09", clear: true }];
  if (dateOfUsedRow("سعر الشراء 53.94", rows) !== null) throw new Error("no matching row must yield null");
  if (dateOfUsedRow("لا أملك معلومات محدثة", rows) !== null) throw new Error("an answer with no figures must yield null");
});

Deno.test("wording that claims today is caught, and the dated sentence survives the cut", () => {
  const claiming = "سعر الدولار في البنوك المصرية وفقاً لآخر تحديثات البنك المركزي المصري يسجل 53.94 جنيه للشراء. بحسب بيانات البنك المركزي بتاريخ 2026-12-01.";
  if (!claimsFreshWording(claiming)) throw new Error("آخر تحديثات must be caught");
  if (!claimsFreshWording("The current rate is 53.94.")) throw new Error("current must be caught");
  const cleaned = stripFreshWordingSentences(claiming);
  if (claimsFreshWording(cleaned)) throw new Error("the claim must not survive the cut");
  if (!cleaned.includes("2026-12-01")) throw new Error("the dated sentence must survive");
  if (claimsFreshWording("بحسب بيانات البنك المركزي بتاريخ 2026-12-01 يسجل 53.94 جنيه.")) throw new Error("a dated sentence is not a claim");
});

Deno.test("cutting the opening sentence takes its successor's dangling «و» with it", () => {
  // Every caller of the cut inherits this: the claim sentence is removed, and the sentence after it was
  // written to continue from it. «النهاردة الأحد. والسعر 52.49.» must not come back as «والسعر 52.49.».
  if (stripFreshWordingSentences("النهاردة الأحد. والسعر 52.49.") !== "السعر 52.49.") {
    throw new Error(`a dangling connective survived: ${stripFreshWordingSentences("النهاردة الأحد. والسعر 52.49.")}`);
  }
  if (stripFreshWordingSentences("النهاردة الأحد. ثم السعر 52.49.") !== "السعر 52.49.") {
    throw new Error("«ثم» was left pointing at a removed sentence");
  }
  // A waw that belongs to the word is not a connective and is left alone.
  if (stripFreshWordingSentences("النهاردة الأحد. واضح إن الأسعار بتختلف.") !== "واضح إن الأسعار بتختلف.") {
    throw new Error("a word was clipped to repair a sentence");
  }
});

Deno.test("a schedule question opens the tool loop, which is where the search can be chosen", () => {
  // The live-fact test that used to sit in tavily.ts is gone: whether a sentence needs the web is the
  // model's reading now. What still has to hold is that the sentence reaches a surface with web.search
  // on it at all, and that is the entry list in tool_need.ts.
  if (!needsToolWork("مواعيد قطارات مصر القاهرة الإسكندرية")) throw new Error("a schedule question must open the tool loop");
  if (!needsToolWork("جدول امتحانات الترم الأول")) throw new Error("a table question must open the tool loop");
  if (needsToolWork("ازيك يا صاحبي")) throw new Error("a greeting must stay in plain chat");
});

Deno.test("no freshness instruction invites a knowledge cutoff or another source", () => {
  // Read on a thin digest, the model covered for it with "آخر معلومة متاحة عندي ... هتحتاج تدور من
  // مصدر تاني", which is a refusal to the person who asked. Every branch forbids it.
  for (const newest of [null, { date: TODAY, clear: true }, { date: "2026-12-03", clear: true }]) {
    const text = buildFreshnessInstruction(newest, TODAY);
    if (!text.includes("Never state a knowledge cutoff")) throw new Error("must forbid a cutoff sentence");
    if (!text.includes("never tell the person to look elsewhere")) throw new Error("must forbid sending the person elsewhere");
  }
});

Deno.test("an unnamed subject asks for the caveat that nothing was clearly about the question", () => {
  // Closing the wrong-number hole without paying for it with a false refusal: the answer may keep a
  // number from a page the word match did not recognise, but it says so in the same breath.
  const text = buildFreshnessInstruction({ date: "2026-12-10", clear: true }, "2026-12-10", { subjectUnnamed: true });
  if (!text.includes("Nothing in the results is clearly about what he asked")) throw new Error("the caveat is missing");
  if (!text.includes("no result was clearly about the question")) throw new Error("the answer must say plainly that nothing matched");
  if (!text.includes("Never present that figure as confirmed for what he asked")) throw new Error("an unnamed figure must not be called confirmed");
  // The date branch must not tell the answer to present an unnamed figure as today's.
  if (text.includes("state the figure as today's")) throw new Error("the caveat contradicts the date rule before it");
  const named = buildFreshnessInstruction({ date: "2026-12-10", clear: true }, "2026-12-10");
  if (named.includes("Nothing in the results is clearly about")) throw new Error("the caveat leaked into a turn with a matching row");
});

Deno.test("an unnamed subject asks for the page the figure came from to be named", () => {
  const text = buildFreshnessInstruction({ date: "2026-12-09", clear: true }, "2026-12-10", { subjectUnnamed: true });
  if (!text.includes("name the page it came from in the same sentence")) throw new Error("the page must be named with the figure");
  // The caveat is not a refusal: nothing here tells the answer to withhold the figure.
  if (/do not state any figure/iu.test(text)) throw new Error("the caveat turned into a refusal");
});

Deno.test("the instruction names the one row the figure may come from", () => {
  // The pile holds numbers about other things. The date clause follows the row the answer used, but
  // nothing stopped the answer from using another row's number in the first place; naming the row is
  // the cheap half of that guard.
  const row = {
    title: "تحويل العملات وأسعار الصرف - بنك فيصل الإسلامي",
    url: "https://www.faisalbank.com.eg/ar/CurrencyCalculator",
  };
  const stale = buildFreshnessInstruction({ date: "2026-12-09", clear: true }, "2026-12-10", { figureSource: row });
  if (!stale.includes("بنك فيصل")) throw new Error("the row's title must be named");
  if (!stale.includes("faisalbank.com.eg")) throw new Error("the row's url must be named");
  if (!stale.includes("Do not state a figure from any other row")) throw new Error("another row's figure must be forbidden");
  const today = buildFreshnessInstruction({ date: "2026-12-10", clear: true }, "2026-12-10", { figureSource: row });
  if (!today.includes("Do not state a figure from any other row")) throw new Error("a today-dated figure needs the same rule");
  const unnamed = buildFreshnessInstruction({ date: "2026-12-10", clear: true }, "2026-12-10");
  if (unnamed.includes("Do not state a figure from any other row")) throw new Error("no row named, no rule");
});

Deno.test("the orphaned waw goes, and a word that begins with it keeps its letter", () => {
  // The link guard's case, 16 Dec, brought to the one place the rule lives.
  assertEquals(dropOrphanedOpening("الرابط التالي: وده اللي هيحظ. والسعر 52 جنيه.", "والسعر 52 جنيه."), "السعر 52 جنيه.");
  // «ف» joins the same way.
  assertEquals(dropOrphanedOpening("الرابط التالي: كلام. فالسعر 52 جنيه.", "فالسعر 52 جنيه."), "السعر 52 جنيه.");
  assertEquals(dropOrphanedOpening("النهاردة الأحد. ثم السعر 52.49.", "ثم السعر 52.49."), "السعر 52.49.");
  // A waw that is part of the word stays: clipping a word to repair a sentence is the worse defect.
  assertEquals(dropOrphanedOpening("النهاردة الأحد. واضح إن السعر 52.49.", "واضح إن السعر 52.49."), "واضح إن السعر 52.49.");
  assertEquals(dropOrphanedOpening("النهاردة الأحد. واحد من العروض سعره 52.49.", "واحد من العروض سعره 52.49."), "واحد من العروض سعره 52.49.");
  // «فال» is a word of its own: the letter alone is not enough, the opener has to be attached.
  assertEquals(dropOrphanedOpening("الرابط التالي: كلام. فال حسن جاي بكرة.", "فال حسن جاي بكرة."), "فال حسن جاي بكرة.");
  // A sentence that was always first keeps its own opening.
  assertEquals(dropOrphanedOpening("والسعر 52 جنيه. الرابط التالي:", "والسعر 52 جنيه."), "والسعر 52 جنيه.");
});

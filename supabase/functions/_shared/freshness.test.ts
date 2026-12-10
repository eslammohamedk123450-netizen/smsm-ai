import { buildFreshnessInstruction, daysBetween } from "./freshness.ts";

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

import { claimsFreshWording, dateOfUsedRow, numbersIn, searchAnswerCoversNothing, stripFreshWordingSentences } from "./freshness.ts";
import { isLiveFactQuery, isWebSearchRequest } from "./tavily.ts";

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

Deno.test("a schedule question is a live fact and reaches the search", () => {
  if (!isLiveFactQuery("مواعيد قطارات مصر القاهرة الإسكندرية")) throw new Error("مواعيد must be a live-fact noun");
  if (!isWebSearchRequest("مواعيد قطارات مصر القاهرة الإسكندرية")) throw new Error("the planner must be allowed to search it");
  if (!isWebSearchRequest("جدول امتحانات الترم الأول")) throw new Error("جدول must be a live-fact noun");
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

Deno.test("spent retries on a stale live figure put the number first, its date second", () => {
  const text = buildFreshnessInstruction({ date: "2026-12-09", clear: true }, "2026-12-10", { liveRetryExhausted: true });
  if (!text.includes("2026-12-09")) throw new Error("the figure's own date must be stated");
  if (!text.includes("the newest figure you have first, then its date in the same sentence")) {
    throw new Error("the order must be figure, then date, then what is missing");
  }
  if (!text.includes("could not be confirmed")) throw new Error("what it could not get must be said");
  if (!text.includes("one short paragraph")) throw new Error("the answer shape must be one short paragraph");
  if (!text.includes("Do not open with the caveat")) throw new Error("the caveat must not lead");
  if (!text.includes("do not describe the searches you ran")) throw new Error("the attempts are not the answer");
  if (/knowledge cutoff/i.test(text.split("Never state a knowledge cutoff")[0] ?? "")) throw new Error("unexpected cutoff wording");
});

Deno.test("an unexhausted stale figure keeps the plain dated instruction", () => {
  const text = buildFreshnessInstruction({ date: "2026-12-09", clear: true }, "2026-12-10");
  if (text.includes("one short paragraph")) throw new Error("the exhausted shape leaked into the ordinary case");
});

// supabase/functions/ai-router/agent/single_date_test.ts
//
// His answer said "حسب آخر تحديث 2026-12-09" and then "ما عنديش بيانات لغاية 10 ديسمبر" in the same
// breath: two clocks, one figure. One date per figure, and it is the source's.

import { dropSecondClock, ensureNotTodaysClause, isSourceDate, NOT_TODAY_CLAUSE } from "./single_date.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const SOURCE = "2026-12-09";
const TODAY = "2026-12-10";

Deno.test("the second clock goes and the source's own date stays", () => {
  const answer = "سعر الدولار 54.03 جنيه حسب آخر تحديث 2026-12-09. ما عنديش بيانات لغاية 10 ديسمبر.";
  const { text, changed } = dropSecondClock(answer, SOURCE);
  check(changed, "the second clock was left in the answer");
  check(text.includes("2026-12-09"), `the source's date did not survive: ${text}`);
  check(!text.includes("10 ديسمبر"), `today's date is still in the answer: ${text}`);
  check(!/لغاية\s*[.؟!]?$/u.test(text), `a connector was left standing: ${text}`);
  check(text.split(/[0-9٠-٩]{4}-[0-9٠-٩]{1,2}-[0-9٠-٩]{1,2}/u).length === 2, `expected exactly one ISO date: ${text}`);
});

Deno.test("a numeric second clock goes, in either digit set", () => {
  const numeric = dropSecondClock("السعر 54.03 بتاريخ 2026-12-09. مقدرتش أأكد رقم 10/12/2026.", SOURCE);
  check(!numeric.text.includes("10/12/2026"), `the numeric second clock survived: ${numeric.text}`);
  check(numeric.text.includes("2026-12-09"), "the source's date did not survive");

  const arabicIndic = dropSecondClock("حسب آخر تحديث 2026-12-09. مفيش بيانات لغاية ١٠ ديسمبر.", SOURCE);
  check(!arabicIndic.text.includes("١٠"), `an Arabic-Indic second clock survived: ${arabicIndic.text}`);
  check(arabicIndic.text.includes("2026-12-09"), "the source's date did not survive");
});

Deno.test("a sentence that was only the second clock is dropped, not left as punctuation", () => {
  const { text } = dropSecondClock("حسب آخر تحديث 2026-12-09.\nمفيش بيانات لغاية 10 ديسمبر.", SOURCE);
  check(!text.includes("مفيش بيانات لغاية"), `the empty clause survived: ${text}`);
  check(text.includes("2026-12-09"), "the source's date did not survive");
});

Deno.test("an answer with no second clock is left exactly as written", () => {
  const clean = "سعر الدولار 54.03 جنيه حسب آخر تحديث 2026-12-09.";
  const { text, changed } = dropSecondClock(clean, SOURCE);
  check(!changed, "a clean answer was rewritten");
  check(text === clean, "a clean answer was changed");

  // A dated figure in a sentence that is not an admission keeps its date.
  const other = "البنك المركزي سجّل 53.98 يوم 2026-12-07، والبنك التجاري 54.12 يوم 2026-12-08.";
  const kept = dropSecondClock(other, SOURCE);
  check(kept.text === other, `a report of several dated figures was rewritten: ${kept.text}`);
});

Deno.test("the source's own date is never treated as a second clock", () => {
  for (const written of ["2026-12-09", "9 ديسمبر", "٩ ديسمبر", "9 December", "Dec 9", "09/12/2026"]) {
    check(isSourceDate(written, SOURCE), `${written} was not read as the source's date`);
  }
  check(!isSourceDate("2026-12-10", SOURCE), "today's date was read as the source's");
  const { changed } = dropSecondClock("ما عنديش بيانات أحدث من 2026-12-09.", SOURCE);
  check(!changed, "the source's own date was removed from an admission sentence");
});

Deno.test("a figure from yesterday carries one clause saying it is not today's", () => {
  // The v167 shape: the figure first, its date in the same sentence, two named sources, no clause.
  const answer = "سعر الدولار النهاردة 54.01 جنيه للشراء و54.11 للبيع، حسب آخر تحديث بتاريخ 2026-12-09 (بنك فيصل الإسلامي وxe.com).";
  const { text, changed } = ensureNotTodaysClause(answer, "2026-12-09", "2026-12-10");
  check(changed, "the closing clause was not added");
  check(text.startsWith(answer), "the clause was put before the figure instead of after it");
  check(text.trimEnd().endsWith(NOT_TODAY_CLAUSE), `the clause is not the last thing he reads: ${text}`);
  check(text.includes("2026-12-09"), "the source's date did not survive");
  check(!text.includes("2026-12-10"), "the clause brought a second date with it");
});

Deno.test("the clause is not repeated, and a today figure gets none", () => {
  const already = "السعر 54.01 بتاريخ 2026-12-09، ومعرفتش أأكد رقم النهاردة.";
  const kept = ensureNotTodaysClause(already, "2026-12-09", "2026-12-10");
  check(!kept.changed, "the clause was added to an answer that already had it");

  const today = "السعر 54.20 جنيه بتاريخ 2026-12-10.";
  const fresh = ensureNotTodaysClause(today, "2026-12-10", "2026-12-10");
  check(!fresh.changed, "a today-dated figure was given the not-today clause");
  check(fresh.text === today, "a today-dated answer was rewritten");
});

Deno.test("the clause goes before a sources list, not inside it", () => {
  const answer = "سعر الدولار 54.01 جنيه بتاريخ 2026-12-09.\n\nالمصادر:\n1. [بنك فيصل الإسلامي](https://www.faisalbank.com.eg/ar/CurrencyCalculator)";
  const { text } = ensureNotTodaysClause(answer, "2026-12-09", "2026-12-10");
  const clauseAt = text.indexOf(NOT_TODAY_CLAUSE);
  const sourcesAt = text.indexOf("المصادر:");
  check(clauseAt > 0 && sourcesAt > clauseAt, `the clause landed after the sources list: ${text}`);
});

Deno.test("the dates an answer carries are listed once each, and one date is not two", async () => {
  const { distinctDates } = await import("./single_date.ts");
  const same = (actual: string[], expected: string[], label: string) => {
    if (actual.length !== expected.length || actual.some((value, index) => value !== expected[index])) {
      throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
  };
  same(distinctDates("حسب آخر تحديث 2026-12-09، وما عنديش بيانات لغاية 10 ديسمبر."), ["2026-12-09", "10 ديسمبر"], "two clocks");
  same(distinctDates("الرقم من 2026-12-09 بس."), ["2026-12-09"], "one clock");
  // The same day written twice is one clock, not two.
  same(distinctDates("التحديث 2026-12-09، وبرضه 09/12/2026."), ["2026-12-09"], "same day twice");
  same(distinctDates("مفيش أي تاريخ هنا."), [], "no dates");
});

Deno.test("a date taken from the document the turn read is not an unsourced clock", async () => {
  const { distinctDates, unsourcedDates } = await import("./single_date.ts");
  const answer = "الفاتورة دي من شركة النور، رقمها 4417، بتاريخ 3 ديسمبر 2026.\nآخر ميعاد للسداد: 20 ديسمبر 2026.";
  const document = "فاتورة شركة النور للتصدير\nتاريخ الإصدار: 3 ديسمبر 2026\nآخر ميعاد للسداد: 20 ديسمبر 2026\nالإجمالي: 51,300 جنيه";
  const dates = distinctDates(answer);
  check(dates.length === 2, `the answer should carry two dates, got ${dates.length}`);
  check(unsourcedDates(dates, [document]).length === 0, "both dates came from the document, so neither is unsourced");
});

Deno.test("a date with no source behind it is still named", async () => {
  const { unsourcedDates } = await import("./single_date.ts");
  const named = unsourcedDates(["3 ديسمبر 2026", "20 ديسمبر 2026"], ["تاريخ الإصدار: 3 ديسمبر 2026"]);
  check(named.length === 1 && named[0] === "20 ديسمبر 2026", `the unsourced date was not named: ${JSON.stringify(named)}`);
  check(unsourcedDates(["3 ديسمبر 2026"], []).length === 1, "no sources means nothing is sourced");
});

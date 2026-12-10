// supabase/functions/ai-router/agent/single_date_test.ts
//
// His answer said "حسب آخر تحديث 2026-12-09" and then "ما عنديش بيانات لغاية 10 ديسمبر" in the same
// breath: two clocks, one figure. One date per figure, and it is the source's.

import { dropSecondClock, isSourceDate } from "./single_date.ts";
import { buildFreshnessInstruction } from "../../_shared/freshness.ts";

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

Deno.test("the instruction behind it says one date, the source's", () => {
  const text = buildFreshnessInstruction({ date: SOURCE, clear: true }, TODAY, { liveRetryExhausted: true });
  check(
    text.includes("One date per figure, and it is the source's own"),
    "the exhausted instruction does not carry the one-date rule",
  );
  check(text.includes("do not write today's date"), "the instruction does not forbid today's date in the answer");
});

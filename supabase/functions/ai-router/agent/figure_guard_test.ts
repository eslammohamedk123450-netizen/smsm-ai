// supabase/functions/ai-router/agent/figure_guard_test.ts
//
// The live turn that named this: the rows carried an XE page comparing the dollar with itself, the draft
// copied its shape and said "1 USD إلى EGP" with no rate in it, and no check in the loop could see it.
// The reviewer caught it, and then the turn ended as a failure.

import { figuresInAnswer, figureGuard, statesRateShape } from "./figure_guard.ts";

const REQUEST = "سعر الدولار النهارده في مصر؟";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

// The rows as the reviewer saw them: the raw search results, rate inside the body.
const ROWS = [
  { text: "بنك فيصل الإسلامي تحويل العملات وأسعار الصرف دولار امريكي البيع الشراء 54.0500 54.1500 اخر تحديث في 2026-12-09" },
  { text: "xe.com 1.00 USD = 54.03397386 EGP Mid-market rate at 22:37 UTC" },
];

Deno.test("a figure that no row states is refused, and the 1 EGP draft is the case", () => {
  const guard = figureGuard("1 USD = 1 EGP", ROWS, REQUEST);
  check(guard.refused, "the draft that said 1 EGP was allowed through");
  check(guard.figures.length === 1 && guard.figures[0] === "1", `expected the figure 1, got ${guard.figures.join(",")}`);
  check(guard.supported.length === 0, `nothing in the rows states a rate of one, got ${guard.supported.join(",")}`);
});

Deno.test("the draft that copied the converter's shape is refused, number or no number", () => {
  // Verbatim from the turn that failed.
  const quoted = "سعر الدولار مقابل الجنيه المصري هو 1 USD إلى EGP، لكن الصفحة لم تُظهر الرقم الفعلي";
  check(figureGuard(quoted, ROWS, REQUEST).refused, "the quoted draft was allowed through");
  // The same shape with no digit in it at all: a sentence with the wrong shape is not an admission.
  const shapeless = "سعر الدولار مقابل الجنيه المصري USD إلى EGP، والصفحة مش موضحة الرقم";
  check(figureGuard(shapeless, ROWS, REQUEST).refused, "a rate-shaped answer with no number was allowed through");
  check(statesRateShape(quoted) && statesRateShape(shapeless), "the rate shape was not recognised");
});

Deno.test("the rate the rows state is not refused, and a date is not a figure", () => {
  const guard = figureGuard("سعر الدولار 54.05 جنيه للشراء بتاريخ 2026-12-09.", ROWS, REQUEST);
  check(!guard.refused, "the answer that used the row's own rate was withheld");
  check(guard.supported.includes("54.05"), `the row's rate was not matched: ${guard.supported.join(",")}`);
  check(!guard.figures.includes("2026"), "the date was counted as a figure the answer asserts");
  check(!guard.figures.includes("09"), "the date was counted as a figure the answer asserts");
});

Deno.test("an answer that states no figure and no conversion is not refused", () => {
  // "I could not confirm it" is an honest answer and has no number to check. Withholding it would turn
  // the guard into the false refusal it exists to avoid.
  check(!figureGuard("مقدرتش أأكد سعر الدولار النهاردة من المصادر.", ROWS, REQUEST).refused, "an honest admission was refused");
  check(!figureGuard("", ROWS, REQUEST).refused, "an empty answer was refused here rather than by review");
  // Naming the pair without asserting a rate is still an admission, not a shape.
  check(!figureGuard("التحويل من الدولار إلى الجنيه مش متاح عندي دلوقتي.", ROWS, REQUEST).refused, "an admission that names the pair was refused");
});

Deno.test("a rounded figure is the row's figure, a converter amount is not", () => {
  check(!figureGuard("الدولار حوالي 54 جنيه.", ROWS, REQUEST).refused, "54 was not read as the row's 54.0500");
  // The same row holds 1.00 as the amount being converted. That must not become evidence for a rate.
  const guard = figureGuard("1 دولار = 1 جنيه", ROWS, REQUEST);
  check(guard.refused, "the converter's 1.00 was read as evidence for a rate of one");
});

Deno.test("a figure the source writes with more precision still supports the answer", () => {
  check(!figureGuard("السعر 54.15 جنيه للبيع.", ROWS, REQUEST).refused, "54.1500 did not support 54.15");
  check(!figureGuard("السعر 54.03397386 جنيه.", ROWS, REQUEST).refused, "the row's own long figure was refused");
});

Deno.test("no rows to check against is not a refusal", () => {
  // A figure read from an invoice or a spreadsheet is not this guard's business, and refusing it would
  // be the false "could not confirm" that a person notices every day.
  check(!figureGuard("الإجمالي 4820 جنيه على الفاتورة.", [], REQUEST).refused, "a figure with no search rows was refused");
  check(!figureGuard("1 USD = 1 EGP", [], REQUEST).refused, "an empty evidence set was read as a wrong answer");
});

Deno.test("a question that is not about a figure is not guarded", () => {
  const news = figureGuard("الأخبار النهاردة 3 عناوين مهمة.", ROWS, "أخبار التقنية النهاردة؟");
  check(!news.refused, "a news answer was guarded as if it were a figure question");
});

Deno.test("figures are read out of the sentence, not out of its dates", () => {
  const figures = figuresInAnswer("في 09/12/2026 الساعة 22:37 كان السعر 54.05 و 54.15");
  check(figures.includes("54.05") && figures.includes("54.15"), `the figures were missed: ${figures.join(",")}`);
  check(!figures.some((figure) => figure.startsWith("2026")), `a date survived: ${figures.join(",")}`);
});

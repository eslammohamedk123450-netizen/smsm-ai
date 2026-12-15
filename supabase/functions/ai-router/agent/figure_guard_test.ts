// supabase/functions/ai-router/agent/figure_guard_test.ts
//
// The live turn that named this: the rows carried an XE page comparing the dollar with itself, the draft
// copied its shape and said "1 USD إلى EGP" with no rate in it, and no check in the loop could see it.
// The reviewer caught it, and then the turn ended as a failure.

import { figuresInAnswer, figureGuard, statesRateShape, withoutUnsupportedFigures } from "./figure_guard.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

// The rows as the reviewer saw them: the raw search results, rate inside the body.
// The rows as the guard sees them: the search result after the self-conversion filter, which is
// what the live turn's evidence was. The XE converter page is not here, because it never reaches
// the writer.
const ROWS = [
  { text: "بنك فيصل الإسلامي تحويل العملات وأسعار الصرف دولار امريكي البيع الشراء 54.0500 54.1500 اخر تحديث في 2026-12-09" },
];

Deno.test("the live turn's own draft is refused: one true figure and one fabricated one", () => {
  // Verbatim shape from the turn that shipped: 50.68 appears in no row, 54.01 and 54.11 do.
  const shipped = "سعر الدولار النهاردة 54.01 جنيه للشراء و54.11 للبيع، يعني حوالي 50.68 جنيه تقريبًا.";
  const rows = [
    { text: "بنك فيصل الإسلامي دولار امريكي 54.0100 54.1100 اخر تحديث في 2026-12-09" },
  ];
  const guard = figureGuard(shipped, rows);
  check(guard.refused, "a fabricated figure beside two true ones was allowed through");
  check(guard.unsupported.includes("50.68"), `50.68 was not named as unsupported: ${guard.unsupported.join(",")}`);
  check(guard.supported.includes("54.01") && guard.supported.includes("54.11"), `the true figures were not read: ${guard.supported.join(",")}`);
});

Deno.test("a rounded figure is not a fabricated one", () => {
  const rows = [{ text: "xe.com 1.00 USD = 55.8791 EGP" }];
  const guard = figureGuard("الدولار 55.88 جنيه.", rows);
  check(!guard.refused, `a rounded figure was refused: unsupported=${guard.unsupported.join(",")}`);
  // And a number that is wrong by more than rounding still is.
  const wrong = figureGuard("الدولار 50.68 جنيه.", rows);
  check(wrong.refused && wrong.unsupported.includes("50.68"), "a figure six percent off the row was accepted");
});

Deno.test("a count in the prose is not a figure the rows have to support", () => {
  const rows = [{ text: "بنك فيصل الإسلامي دولار امريكي 54.0100 54.1100" }];
  check(!figureGuard("الدولار 54.01 جنيه، وده أعلى من 3 شهور فاتت.", rows).refused, "a count in the prose was refused as a figure");
  // The same number beside a currency is a figure, and has to be supported.
  check(figureGuard("الدولار 54.01 جنيه، واليورو 3 جنيه.", rows).refused, "a short figure beside a currency was not checked");
});

Deno.test("the draft that copied the converter's shape is refused, number or no number", () => {
  // Verbatim from the turn that failed.
  const quoted = "سعر الدولار مقابل الجنيه المصري هو 1 USD إلى EGP، لكن الصفحة لم تُظهر الرقم الفعلي";
  check(figureGuard(quoted, ROWS).refused, "the quoted draft was allowed through");
  // The same shape with no digit in it at all: a sentence with the wrong shape is not an admission.
  const shapeless = "سعر الدولار مقابل الجنيه المصري USD إلى EGP، والصفحة مش موضحة الرقم";
  check(figureGuard(shapeless, ROWS).refused, "a rate-shaped answer with no number was allowed through");
  check(statesRateShape(quoted) && statesRateShape(shapeless), "the rate shape was not recognised");
});

Deno.test("the rate the rows state is not refused, and a date is not a figure", () => {
  const guard = figureGuard("سعر الدولار 54.05 جنيه للشراء بتاريخ 2026-12-09.", ROWS);
  check(!guard.refused, "the answer that used the row's own rate was withheld");
  check(guard.supported.includes("54.05"), `the row's rate was not matched: ${guard.supported.join(",")}`);
  check(!guard.figures.includes("2026"), "the date was counted as a figure the answer asserts");
  check(!guard.figures.includes("09"), "the date was counted as a figure the answer asserts");
});

Deno.test("an answer that states no figure and no conversion is not refused", () => {
  // "I could not confirm it" is an honest answer and has no number to check. Withholding it would turn
  // the guard into the false refusal it exists to avoid.
  check(!figureGuard("مقدرتش أأكد سعر الدولار النهاردة من المصادر.", ROWS).refused, "an honest admission was refused");
  check(!figureGuard("", ROWS).refused, "an empty answer was refused here rather than by review");
  // Naming the pair without asserting a rate is still an admission, not a shape.
  check(!figureGuard("التحويل من الدولار إلى الجنيه مش متاح عندي دلوقتي.", ROWS).refused, "an admission that names the pair was refused");
});

Deno.test("a rounded figure is the row's figure, a converter amount is not", () => {
  check(!figureGuard("الدولار حوالي 54 جنيه.", ROWS).refused, "54 was not read as the row's 54.0500");
  // The same row holds 1.00 as the amount being converted. That must not become evidence for a rate.
  const guard = figureGuard("1 دولار = 1 جنيه", ROWS);
  check(guard.refused, "the converter's 1.00 was read as evidence for a rate of one");
});

Deno.test("a figure the source writes with more precision still supports the answer", () => {
  check(!figureGuard("السعر 54.15 جنيه للبيع.", ROWS).refused, "54.1500 did not support 54.15");
  check(!figureGuard("السعر 54.05 جنيه.", ROWS).refused, "the row's own figure was refused");
});

Deno.test("no rows to check against is not a refusal", () => {
  // A figure read from an invoice or a spreadsheet is not this guard's business, and refusing it would
  // be the false "could not confirm" that a person notices every day.
  check(!figureGuard("الإجمالي 4820 جنيه على الفاتورة.", []).refused, "a figure with no search rows was refused");
  check(!figureGuard("1 USD = 1 EGP", []).refused, "an empty evidence set was read as a wrong answer");
});

Deno.test("a question that is not about a figure is not guarded", () => {
  const news = figureGuard("الأخبار النهاردة 3 عناوين مهمة.", ROWS);
  check(!news.refused, "a news answer was guarded as if it were a figure question");
});

Deno.test("figures are read out of the sentence, not out of its dates", () => {
  const figures = figuresInAnswer("في 09/12/2026 الساعة 22:37 كان السعر 54.05 و 54.15");
  check(figures.includes("54.05") && figures.includes("54.15"), `the figures were missed: ${figures.join(",")}`);
  check(!figures.some((figure) => figure.startsWith("2026")), `a date survived: ${figures.join(",")}`);
});

Deno.test("a rate answered as the reciprocal of the row is supported", () => {
  // The live turn: xe.com stated 1 EGP = 0.0185466 USD, the draft said 1 USD is about 53.9 EGP, and
  // the guard refused an honest answer because it only compared literal numbers.
  const rows = [{ text: "xe.com 4 December 2026: 1 EGP equals 0.0185466 USD" }];
  const draft = "أقرب معلومة متاحة بتاريخ 4 ديسمبر 2026: 1 جنيه مصري = 0.0185466 دولار، أي تقريباً 1 دولار ≈ 53.9 جنيه مصري.";
  const guard = figureGuard(draft, rows);
  check(!guard.refused, `the reciprocal of the row's rate was refused: unsupported=${guard.unsupported.join(",")}`);
  check(guard.supported.includes("53.9"), "53.9 should be supported by the row's 0.0185466");
});

Deno.test("the reciprocal rule admits nothing else: an unrelated figure is still refused", () => {
  const rows = [{ text: "xe.com 4 December 2026: 1 EGP equals 0.0185466 USD" }];
  const fabricated = "سعر الدولار النهاردة 61.2 جنيه.";
  const guard = figureGuard(fabricated, rows);
  check(guard.refused, "a figure with no relationship to any row was allowed through");
  check(guard.unsupported.includes("61.2"), "61.2 must be reported as unsupported");
});

Deno.test("a short figure cannot be supported by a reciprocal of a short figure", () => {
  const rows = [{ text: "the table says 0.25 for this row" }];
  const guard = figureGuard("القيمة النهاردة 4 جنيه.", rows);
  check(guard.refused, "4 must not be supported by a row saying 0.25");
});

Deno.test("one fabricated figure costs its sentence, not the answer", () => {
  // The live turn that named this guard shipped "1 USD = 50.68" beside true rows. Refusing the whole
  // draft is the same disease as replacing an answer for one bad word.
  const answer = "الدولار النهاردة 54.05 جنيه حسب البنك المركزي. وفي السوق السودا بـ 78.90 جنيه. الفرق بينهم كبير.";
  const trimmed = withoutUnsupportedFigures(answer, ["78.90"]);
  check(!trimmed.text.includes("78.90"), "the unsupported figure is gone");
  check(trimmed.text.includes("54.05"), "the supported figure stays");
  check(trimmed.text.includes("الفرق بينهم كبير"), "the rest of the answer stays");
  check(trimmed.removed.length === 1, "one sentence was removed");
});

Deno.test("a figure inside a longer number is not the same figure", () => {
  const answer = "المجموع 5400 جنيه. والرقم اللي مش متأكد منه 54.05.";
  const trimmed = withoutUnsupportedFigures(answer, ["54.05"]);
  check(trimmed.text.includes("5400"), "5400 is not 54");
  check(!trimmed.text.includes("54.05"), "the unsupported one is gone");
});

Deno.test("an answer with nothing left reports nothing left", () => {
  const trimmed = withoutUnsupportedFigures("الدولار بـ 78.90 جنيه.", ["78.90"]);
  check(trimmed.text.trim().length === 0, "no sentence survives");
  check(trimmed.removed.length === 1, "and the removal is reported");
});

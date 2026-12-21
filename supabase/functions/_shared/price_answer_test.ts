import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { ensureFiguresCarryTheirLink, PRICE_IN_UNREADABLE_FILE_SENTENCE, PRICE_NO_LINKED_SOURCE_SENTENCE } from "./price_answer.ts";

// The number and its link are one sentence, checked after the model wrote it.
//
// The failure these pin, measured on the live build on 16 Dec: the block carried a URL on every price
// line and told the model every number must appear with its link, and the reply printed the number with
// no link. The instruction was already there and already failed, so this is a check rather than a third
// instruction. Two outcomes only: the sentence takes the link of the source its number came from, or it
// goes.

const FIGURES = [
  { value: "45,000", url: "https://www.youm7.com/story/1" },
  { value: "47,000", url: "https://www.masrawy.com/story/2" },
];

Deno.test("a price figure with no link on its line takes the link of the source it came from", () => {
  const result = ensureFiguresCarryTheirLink("الآيفون 17 برو سعره 45,000 جنيه في مصر.", FIGURES);
  assertEquals(result.rewritten, 1);
  assertEquals(result.unconfirmed, 0);
  assert(result.text.includes("https://www.youm7.com/story/1"), result.text);
  assert(result.text.includes("45,000 جنيه"), "the sentence itself is not rewritten, only given its link");
});

Deno.test("a price figure with no source line keeps its sentence and is counted", () => {
  // Owner's decision, 17 Dec: the guard says the number is not confirmed; it does not delete the words.
  // The old behaviour cut the sentence, and a reply whose every sentence was a price came back empty.
  const result = ensureFiguresCarryTheirLink(
    "الآيفون 17 برو سعره 52,000 جنيه في مصر.\nوبتلاقيه في كل الفروع.",
    FIGURES,
  );
  assertEquals(result.unconfirmed, 1);
  assertEquals(result.rewritten, 0);
  assert(result.text.includes("52,000"), result.text);
  assert(result.text.includes("وبتلاقيه في كل الفروع"), result.text);
  assertEquals(result.emptied, false);
});

Deno.test("a sentence that already carries a link is left exactly as it is", () => {
  const said = "الآيفون 17 برو سعره 45,000 جنيه (https://www.youm7.com/story/1).";
  const result = ensureFiguresCarryTheirLink(said, FIGURES);
  assertEquals(result.text, said);
  assertEquals(result.rewritten, 0);
  assertEquals(result.unconfirmed, 0);
});

Deno.test("a number in prose is not a price claim and is never cut", () => {
  // Three digits, no currency word, no source line: this is a count in a sentence, not a figure.
  const said = "المقارنة دي معمولة على 400 مراجعة من المستخدمين.";
  const result = ensureFiguresCarryTheirLink(said, FIGURES);
  assertEquals(result.text, said);
  assertEquals(result.unconfirmed, 0);
});

Deno.test("two source figures in one sentence take both links, in the order they were offered", () => {
  const result = ensureFiguresCarryTheirLink("الأسعار من 45,000 جنيه لحد 47,000 جنيه.", FIGURES);
  assertEquals(result.rewritten, 1);
  assert(result.text.includes("https://www.youm7.com/story/1"), result.text);
  assert(result.text.includes("https://www.masrawy.com/story/2"), result.text);
});

Deno.test("Arabic-Indic digits are the same figure, not a shape the check cannot see", () => {
  const result = ensureFiguresCarryTheirLink("سعره ٤٥٬٠٠٠ جنيه.", FIGURES);
  assertEquals(result.rewritten, 1);
  assert(result.text.includes("https://www.youm7.com/story/1"), result.text);
});

Deno.test("with no rows at all the reply survives and the warning is added", async () => {
  const { withUnconfirmedFigureNote } = await import("./price_answer.ts");
  const said = "سعره حوالي 52,000 جنيه في مصر.";
  const result = ensureFiguresCarryTheirLink(said, []);
  assertEquals(result.unconfirmed, 1);
  assertEquals(result.emptied, false);
  const served = withUnconfirmedFigureNote(result.text, "الرقم ده مش متأكد منه.");
  assert(served.startsWith(said), served);
  assert(served.includes("مش متأكد"), served);
  // The sentence that used to replace the whole reply is no longer what the person reads.
  assert(!served.includes(PRICE_NO_LINKED_SOURCE_SENTENCE), served);
});

Deno.test("an empty body is the only case that serves the note alone", async () => {
  const { withUnconfirmedFigureNote } = await import("./price_answer.ts");
  assertEquals(withUnconfirmedFigureNote("   ", "ملاحظة"), "ملاحظة");
  assertEquals(withUnconfirmedFigureNote("جسم", ""), "جسم");
});

Deno.test("empty parentheses are removed and the sentence around them stays", async () => {
  const { stripEmptyParens } = await import("./price_answer.ts");
  assertEquals(stripEmptyParens("() المصادر: مثال"), "المصادر: مثال");
  assertEquals(stripEmptyParens("السعر 53.59 جنيه ()."), "السعر 53.59 جنيه.");
  // A real link in brackets is not an empty frame and must not be touched.
  const withLink = "السعر 53.59 (https://www.youm7.com/story/1)";
  assertEquals(stripEmptyParens(withLink), withLink);
});

Deno.test("the answer's own shape survives: line breaks and sentence order are kept", () => {
  const said = "أهلاً يا سمسم.\n\nالآيفون 17 برو سعره 45,000 جنيه.\n\nولو عايز أعرف حاجة تانية قوللي.";
  const result = ensureFiguresCarryTheirLink(said, FIGURES);
  assertEquals(result.rewritten, 1);
  assertEquals(result.text.split("\n").length, said.split("\n").length);
  assert(result.text.startsWith("أهلاً يا سمسم."), result.text);
  assert(result.text.trimEnd().endsWith("قوللي."), result.text);
});

Deno.test("a price figure with no row behind it becomes the honest sentence", async () => {
  const { figuresMustHaveRows, PRICE_NO_LINKED_SOURCE_SENTENCE } = await import("./price_answer.ts");
  // The exact reply the chat route served on 16 Dec, with no row and no link behind it.
  const served = "السعر اللي طلع عندي النهاردة من موقع الأسبوع:52.49 جنيه للدولار.";
  const verdict = figuresMustHaveRows(served, []);
  assertEquals(verdict.replaced, true);
  assertEquals(verdict.text, PRICE_NO_LINKED_SOURCE_SENTENCE);
  assertEquals(verdict.figure, "52.49");
  // What the person actually reads, asserted on the words and not only against the constant: with both
  // sides read from PRICE_NO_LINKED_SOURCE_SENTENCE this passed on an empty sentence. Review, 16 Dec.
  assert(verdict.text.trim().length > 0, "the person would read an empty bubble");
  assert(verdict.text.includes("مش هقول رقم"), `the honest sentence does not say it will not invent a number: ${verdict.text}`);
  assert(verdict.text.includes("من مصدر"), `the honest sentence does not say it needs a source: ${verdict.text}`);
  assert(!verdict.text.includes("52.49"), `the figure survived into the sentence: ${verdict.text}`);

  // The same figure backed by a row is left alone.
  const backed = figuresMustHaveRows(served, ["البنك المركزي: 52.49 جنيه للدولار - 16 ديسمبر 2026"]);
  assertEquals(backed.replaced, false);
  assertEquals(backed.text, served);

  // A row that carries a different number does not back this one.
  assertEquals(figuresMustHaveRows(served, ["البنك المركزي: 51.20 جنيه"]).replaced, true);

  // A sentence with no currency word is prose that happens to carry a number.
  assertEquals(figuresMustHaveRows("عندي 52.49 من الحاجات", []).replaced, false);
});

Deno.test("a file the person sent backs the figure in the answer", async () => {
  const { figuresMustHaveRowsWithAttachments } = await import("./price_answer.ts");
  const summary = "المبلغ الإجمالي 51300 جنيه، وآخر ميعاد للسداد 20 ديسمبر 2026.";
  const invoice = "فاتورة رقم 88\nالمبلغ الإجمالي: 51300 جنيه\nآخر ميعاد للسداد: 20 ديسمبر 2026";

  // Without the file the gate deletes the summary - that is what happened at 23:30 on 16 Dec.
  const withoutFile = figuresMustHaveRowsWithAttachments(summary, [], 0);
  assertEquals(withoutFile.verdict.replaced, true);

  // With the file as a row the same sentence stands.
  const withFile = figuresMustHaveRowsWithAttachments(summary, [invoice], 1);
  assertEquals(withFile.verdict.replaced, false);
  assertEquals(withFile.verdict.text, summary);
  assertEquals(withFile.rows, 1);

  // A file that produced no text is not a licence to state a number: the gate still runs, and the
  // sentence names the file, not the source. Owner's decision, 17 Dec.
  const noText = figuresMustHaveRowsWithAttachments(summary, [], 1);
  assertEquals(noText.verdict.replaced, true);
  assertEquals(noText.verdict.text, PRICE_IN_UNREADABLE_FILE_SENTENCE);
  assert(!noText.verdict.text.includes("بعته"), `the sentence claims he sent it just now: ${noText.verdict.text}`);
  // When the name is known it is used, because the name is what says which file.
  const named = figuresMustHaveRowsWithAttachments(summary, [], 1, "فاتورة ديسمبر.pdf");
  assertEquals(named.verdict.text, "الرقم ده جوه الملف «فاتورة ديسمبر.pdf»، ومقدرتش أقرا الملف.");
  const stored = figuresMustHaveRowsWithAttachments(summary, [], 1, null);
  assertEquals(stored.verdict.text, PRICE_IN_UNREADABLE_FILE_SENTENCE);
  assertEquals(noText.unreadableFile, true);
  assert(noText.verdict.text.includes("جوه الملف"), `the sentence does not name the file: ${noText.verdict.text}`);
  assert(!noText.verdict.text.includes("من مصدر"), `the sentence blames the source instead: ${noText.verdict.text}`);
  // With no file at all the same figure still gets the source sentence.
  const noFile = figuresMustHaveRowsWithAttachments(summary, [], 0);
  assertEquals(noFile.verdict.text, PRICE_NO_LINKED_SOURCE_SENTENCE);
  assertEquals(noFile.unreadableFile, false);
});

Deno.test("the turn's evidence is one list, and a stored document is evidence", async () => {
  const { turnEvidenceRows } = await import("./price_answer.ts");
  const rows = turnEvidenceRows({
    attachmentTexts: ["فاتورة: 51300 جنيه"],
    documentTexts: ["", "  ", "المبلغ الإجمالي 51300 جنيه"],
  });
  assertEquals(rows.length, 2);
  assertEquals(rows[1], "المبلغ الإجمالي 51300 جنيه");
  assertEquals(turnEvidenceRows({}).length, 0);
  assertEquals(turnEvidenceRows({ attachmentTexts: ["", " "], documentTexts: [] }).length, 0);
});

Deno.test("an empty link the model wrote is repaired with the real one, not left beside it", () => {
  // Measured on v552: the reply carried «[53.80 جنيه]()». LINK needs an http url, so the sentence
  // counted as one with no link, the guard added the real url after it, and the empty pair stayed on
  // screen. The repair belongs to the same guard that adds the link.
  const said = "الدولار النهاردة [53.80 جنيه]() في البنك الأهلي.";
  const result = ensureFiguresCarryTheirLink(said, FIGURES_53);
  assertEquals(result.rewritten, 1);
  assertEquals(result.text.includes("https://www.cbe.org.eg/rates"), true, result.text);
  assertEquals(result.text.includes("()"), false, `the empty pair survived: ${result.text}`);
  assertEquals(result.text.includes("53.80 جنيه"), true, "the figure itself is kept");
});

Deno.test("a bare empty pair goes too, with or without spaces inside", () => {
  for (const said of ["سعر الدولار 53.80 جنيه () النهاردة.", "سعر الدولار 53.80 جنيه (  ) النهاردة."]) {
    const result = ensureFiguresCarryTheirLink(said, FIGURES_53);
    assertEquals(result.rewritten, 1);
    assertEquals(/\(\s*\)/u.test(result.text), false, `an empty pair survived: ${result.text}`);
    assertEquals(result.text.includes("https://www.cbe.org.eg/rates"), true, result.text);
  }
});

const FIGURES_53 = [{ value: "53.80", url: "https://www.cbe.org.eg/rates" }];

Deno.test("a figure whose url is only spaces prints no empty frame", () => {
  // The v552 specimen: the model's own draft had no parens at all, and the reply the person read had
  // «()». A url of one space passed `length > 0`, reached `urls`, and `join` printed nothing.
  const said = "سعر الدولار النهاردة 53.80 جنيه في البنك الأهلي.";
  const result = ensureFiguresCarryTheirLink(said, [{ value: "53.80", url: "   " }]);
  assertEquals(result.text.includes("()"), false, `an empty frame was printed: ${result.text}`);
  assertEquals(result.text.includes("53.80 جنيه"), true, "the number was thrown away with the missing link");
  assertEquals(result.rewritten, 0);
  assertEquals(result.unconfirmed, 0);
});

Deno.test("a figure with no usable url leaves the sentence exactly as it was", () => {
  const said = "الدولار 53.80 جنيه النهاردة، والسعر ده من البنك الأهلي.";
  const result = ensureFiguresCarryTheirLink(said, [{ value: "53.80", url: "" }]);
  assertEquals(result.text, said);
});

Deno.test("a number that was never offered is still dropped", () => {
  const result = ensureFiguresCarryTheirLink("سعر الدولار 99.99 جنيه النهاردة.", FIGURES_53);
  assertEquals(result.unconfirmed, 1);
});

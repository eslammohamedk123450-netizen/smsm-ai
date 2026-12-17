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
  assertEquals(result.dropped, 0);
  assert(result.text.includes("https://www.youm7.com/story/1"), result.text);
  assert(result.text.includes("45,000 جنيه"), "the sentence itself is not rewritten, only given its link");
});

Deno.test("a price figure that appears in no source line loses its sentence", () => {
  const result = ensureFiguresCarryTheirLink(
    "الآيفون 17 برو سعره 52,000 جنيه في مصر.\nوبتلاقيه في كل الفروع.",
    FIGURES,
  );
  assertEquals(result.dropped, 1);
  assertEquals(result.rewritten, 0);
  assert(!result.text.includes("52,000"), result.text);
  assert(result.text.includes("وبتلاقيه في كل الفروع"), result.text);
});

Deno.test("a sentence that already carries a link is left exactly as it is", () => {
  const said = "الآيفون 17 برو سعره 45,000 جنيه (https://www.youm7.com/story/1).";
  const result = ensureFiguresCarryTheirLink(said, FIGURES);
  assertEquals(result.text, said);
  assertEquals(result.rewritten, 0);
  assertEquals(result.dropped, 0);
});

Deno.test("a number in prose is not a price claim and is never cut", () => {
  // Three digits, no currency word, no source line: this is a count in a sentence, not a figure.
  const said = "المقارنة دي معمولة على 400 مراجعة من المستخدمين.";
  const result = ensureFiguresCarryTheirLink(said, FIGURES);
  assertEquals(result.text, said);
  assertEquals(result.dropped, 0);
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

Deno.test("when the block offered no price at all, no price sentence survives", () => {
  const result = ensureFiguresCarryTheirLink("سعره حوالي 52,000 جنيه في مصر.", []);
  assertEquals(result.dropped, 1);
  assertEquals(result.emptied, true);
  // The caller owes the person this line instead of silence.
  assert(PRICE_NO_LINKED_SOURCE_SENTENCE.includes("مفيش"), PRICE_NO_LINKED_SOURCE_SENTENCE);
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
  assertEquals(named.verdict.text, "الرقم ده جوه الملف «فاتورة ديسمبر.pdf»، ومش قادر أقرا الملف.");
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

Deno.test("a figure the person gave is a given, not a claim", async () => {
  const { figuresMustHaveRowsWithAttachments, PRICE_NO_LINKED_SOURCE_SENTENCE } = await import("./price_answer.ts");
  // 17 Dec, a live turn on a test account. He wrote the mechanic's figure himself - «الميكانيكي قاللي
  // الطرمبة باظت وتكلفتها ٤٠٠٠ جنيه» - and the reply he got was the honest sentence: the gate refused a
  // number he had just handed it, and answered a question he did not ask.
  const hisWords =
    "الميكانيكي عم صابر قاللي الطرمبة باظت وتكلفتها ٤٠٠٠ جنيه، والفواتير بتيجي يوم ١٢ ديسمبر، وأنا مش عارف أعمل إيه";
  const answer =
    "٤٠٠٠ جنيه مرة واحدة كتير. عم صابر قال إن الفاتورة بتيجي يوم ١٢ ديسمبر، فلو كده استنى لآخر الشهر قبل ما تصلحها.";
  const his = figuresMustHaveRowsWithAttachments(answer, [], 0, null, hisWords);
  assertEquals(his.verdict.replaced, false, "his own figure was treated as a claim");
  // The whole answer comes back, so the date and the name he gave survive beside his figure.
  assertEquals(his.verdict.text, answer);
  assert(his.verdict.text.includes("١٢ ديسمبر"), "the date he gave was cut");
  assert(his.verdict.text.includes("عم صابر"), "the name he gave was cut");

  // His words are not a licence for a different number: a figure he never gave is still cut.
  const invented = "الطرمبة بتتكلف 9000 جنيه في السوق.";
  assertEquals(figuresMustHaveRowsWithAttachments(invented, [], 0, null, hisWords).verdict.replaced, true);

  // A price from an ad he sent, pasted in his own message, is his word too.
  const adPasted = "الإعلان بيقول 3200 جنيه شامل التركيب.";
  const hisAd = "شوف الإعلان ده: «طرمبة أصلية 3200 جنيه شامل التركيب»";
  assertEquals(figuresMustHaveRowsWithAttachments(adPasted, [], 0, null, hisAd).verdict.replaced, false);

  // With nothing from him, the gate does exactly what it did before: the same answer is refused.
  assertEquals(
    figuresMustHaveRowsWithAttachments(answer, [], 0, null, "").verdict.text,
    PRICE_NO_LINKED_SOURCE_SENTENCE,
  );

  // And an unreadable file is still an unreadable file, even with his words in hand.
  const unreadable = figuresMustHaveRowsWithAttachments(invented, [], 1, "فاتورة.pdf", hisWords);
  assertEquals(unreadable.unreadableFile, true);
  assertEquals(unreadable.verdict.replaced, true);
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

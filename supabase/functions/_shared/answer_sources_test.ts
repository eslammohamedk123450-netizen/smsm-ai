import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { codeSourcesBlock, dropModelSourcesBlock, rowsUsedByAnswer, withCodeSources } from "./answer_sources.ts";

// The live reply of v653, request dc9fe871: the outlet was named, the block had no address, and the
// person could not check the number.
const LIVE = `حسب المصري اليوم (الاثنين 21 ديسمبر 2026)، سعر طن حديد عز النهاردة في مصر 43 ألف جنيه، ومتوسطه حوالي 41 ألف و640 جنيه.

المصادر:
- أسعار الحديد والأسمنت اليوم الاثنين 21 ديسمبر 2026 في مصر.. طن عز يسجل هذا السعر | المصري اليوم — (2026-12-21)`;

const ROWS = [
  { title: "أسعار الحديد | المصري اليوم", url: "https://www.almasryalyoum.com/news/details/4443806", content: "سعر طن حديد عز 43,000 جنيه للطن" },
  { title: "خبر تاني", url: "https://example.com/other", content: "الأسمنت 4,100 جنيه" },
];

Deno.test("the block is built from the row the answer used, not from every row the search returned", () => {
  const used = rowsUsedByAnswer(LIVE, ROWS);
  assertEquals(used.length, 1);
  const block = codeSourcesBlock(used);
  assertEquals(block.includes("https://www.almasryalyoum.com/news/details/4443806"), true);
  assertEquals(block.includes("example.com/other"), false, "a row the answer did not use is in the block");
});

Deno.test("a header the model wrote without links goes, and the code's block takes its place", () => {
  const { text, changed } = withCodeSources(LIVE, ROWS);
  assertEquals(changed, true);
  assertEquals((text.match(/المصادر:/gu) ?? []).length, 1, "two headers");
  assertEquals(text.includes("https://www.almasryalyoum.com/news/details/4443806"), true);
  assertEquals(text.includes("— (2026-12-21)"), false, "the linkless line survived");
});

Deno.test("a block that already carries a link still goes, because the code's block replaces it", () => {
  const cited = `السعر 43,000 جنيه.\n\nالمصادر:\n1. [المصري اليوم](https://www.almasryalyoum.com/news/details/4443806)`;
  const { text, changed } = withCodeSources(cited, ROWS);
  assertEquals(dropModelSourcesBlock(cited).dropped, true);
  assertEquals(changed, true);
  assertEquals((text.match(/المصادر:/gu) ?? []).length, 1, "two headers");
});

Deno.test("two headers in one reply become one", () => {
  const twice = `السعر 43,000 جنيه.\n\nالمصادر:\n- المصري اليوم\n\nالمصادر:\n1. https://www.almasryalyoum.com/news/details/4443806`;
  const { text } = withCodeSources(twice, ROWS);
  assertEquals((text.match(/المصادر:/gu) ?? []).length, 1);
});

Deno.test("a date sentence after the block stays in the body, outside the block", () => {
  const withDate = `السعر 43,000 جنيه.\n\nالمصادر:\n- المصري اليوم — (2026-12-21)\n\nآخر تحديث للأسعار كان النهاردة الصبح.`;
  const { text } = withCodeSources(withDate, ROWS);
  assertEquals(text.includes("آخر تحديث للأسعار كان النهاردة الصبح."), true, "a sentence was swallowed by the block");
  assertEquals(text.indexOf("آخر تحديث") < text.indexOf("المصادر:"), true, "the sentence sits inside the block");
});

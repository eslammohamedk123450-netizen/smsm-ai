import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { countWords, lengthInstruction, needsMoreText, requestedPages, wordsTarget } from "./page_fill.ts";

Deno.test("a page count in the request is read in Arabic and English", () => {
  assertEquals(requestedPages("اعملي ملف PDF صفحة واحدة عن أهمية القراءة"), 1);
  assertEquals(requestedPages("عايز اعمل بي دي اف ... صفحه 1"), 1);
  assertEquals(requestedPages("محتاج ٣ صفحات عن القراءة"), 3);
  assertEquals(requestedPages("give me a 2-page brief"), 2);
  assertEquals(requestedPages("three pages please"), 3);
  assertEquals(requestedPages("اكتبلي عن القراءة"), null);
});

Deno.test("the target for one page is a full page, not a heading", () => {
  assertEquals(wordsTarget(1), 480);
  assertEquals(wordsTarget(null), null);
});

Deno.test("a 102-word answer does not fill one requested page", () => {
  const thin = "القراءة مهمة جدا. ".repeat(6);
  assertEquals(countWords(thin) < 480, true);
  assertEquals(needsMoreText(thin, 1), true);
});

Deno.test("a full page of text needs no expansion", () => {
  const full = "كلمة ".repeat(500);
  assertEquals(needsMoreText(full, 1), false);
  assertEquals(needsMoreText(full, null), false);
});

Deno.test("the length instruction names the words and forbids padding", () => {
  const arabic = lengthInstruction(1, true);
  assertEquals(arabic.includes("480"), true);
  assertEquals(arabic.includes("حشو"), true);
  assertEquals(lengthInstruction(null, true), "");
});

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { excerptForAnswer, formatEvidenceRow, formatUndatedEvidenceRow } from "./evidence_rows.ts";

// Real content field from a live news search (aitnews.com, 09 Dec 2026), cut to two sentences.
const LIVE_CONTENT = "# كاسبرسكي: 522 ألف ملف خبيث يوميًا في هجمات تنتحل أدوات الذكاء الاصطناعي\nوشملت الهجمات برمجيات وتطبيقات تنتحل أسماء أدوات ذكاء اصطناعي مشهورة، بحسب تقرير الشركة. وقالت الشركة إن الملفات انتشرت عبر منشورات تروج لنسخ مجانية مزيفة.\nتابع القراءة";

Deno.test("an excerpt carries what the source says, not only its headline", () => {
  const { text, headlineOnly } = excerptForAnswer(LIVE_CONTENT, "كاسبرسكي: 522 ألف ملف خبيث يوميًا في هجمات تنتحل أدوات الذكاء الاصطناعي");
  assertEquals(headlineOnly, false);
  if (!text.includes("وشملت الهجمات")) throw new Error("the body must survive the excerpt");
  if (text.includes("كاسبرسكي:")) throw new Error("the headline is already a field of its own; it must not be repeated in the body");
  if (text.length > 420) throw new Error("the excerpt must stay bounded");
  if (text.split(".").length < 2) throw new Error("two or three sentences are the point");
});

Deno.test("the outlet's own name above the headline is dropped", () => {
  const { text } = excerptForAnswer("البوابة التقنية\n\nأعلنت شركة إنسبشن42 إطلاق مجموعة نماذج صوتية جديدة لفهم الكلام. وقالت إن النماذج تغطي لهجات المنطقة.", "إطلاق بيان");
  if (text.startsWith("البوابة التقنية")) throw new Error("a site name is not content");
  if (!text.startsWith("أعلنت")) throw new Error("the first real sentence must lead");
});

Deno.test("a source that gave only a headline is called a headline, not padded", () => {
  const { text, headlineOnly } = excerptForAnswer("", "عنوان فقط");
  assertEquals(headlineOnly, true);
  assertEquals(text, "");
  const row = formatEvidenceRow({ date: "2026-12-09", clear: true, outlet: "aitnews.com", title: "عنوان فقط", content: "", url: "https://aitnews.com/x" });
  if (!row.includes("[headline only")) throw new Error("the row must say the source gave no body text");
});

Deno.test("a dated row states date, outlet, headline, body and url in that order", () => {
  const row = formatEvidenceRow({ date: "2026-12-09", clear: true, outlet: "aitnews.com", title: "خبر", content: LIVE_CONTENT, url: "https://aitnews.com/x" });
  const parts = row.split(" | ");
  assertEquals(parts[0], "2026-12-09");
  assertEquals(parts[1], "aitnews.com");
  assertEquals(parts[2], "خبر");
  if (!parts[3].includes("وشملت الهجمات")) throw new Error("the body sits in its own field");
  assertEquals(parts[parts.length - 1], "https://aitnews.com/x");
});

Deno.test("a row with no date says undated rather than implying it is recent", () => {
  const row = formatUndatedEvidenceRow({ outlet: "example.com", title: "خبر", content: LIVE_CONTENT, url: "https://example.com/x" });
  if (!row.startsWith("undated | example.com |")) throw new Error("an undated row must say so first");
});

Deno.test("the headline and the outlet name above it are both dropped, in one pass", () => {
  // Measured live: the content field is "# <headline>", then the outlet name, then the body.
  const content = "# كاسبرسكي: 522 ألف ملف خبيث يوميًا في هجمات تنتحل أدوات الذكاء الاصطناعي\nالبوابة التقنية\nوشملت الهجمات برمجيات وتطبيقات تنتحل أسماء أدوات مشهورة. وقالت الشركة إن حلولها تصدت لها.";
  const { text } = excerptForAnswer(content, "كاسبرسكي: 522 ألف ملف خبيث يوميًا في هجمات تنتحل أدوات الذكاء الاصطناعي");
  if (!text.startsWith("وشملت")) throw new Error(`the body must lead, got: ${text.slice(0, 40)}`);
});

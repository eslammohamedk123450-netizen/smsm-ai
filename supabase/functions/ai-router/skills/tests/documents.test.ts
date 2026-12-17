// Documents family: pure code, no model, no key. A skill passes only when a real, openable Office
// file comes out with the right parts inside it, and when bad input is refused instead of producing
// an empty document.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runSkill } from "../runner.ts";
import { renderFetch, stubCtx, text, unzipEntry, zipHas, zipNames } from "./_stub.ts";
import { skillAgentTools } from "../registry.ts";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

Deno.test("document.word: builds a real docx and returns one link", async () => {
  const { ctx, capture } = stubCtx();
  const result = await runSkill("document.word", { title: "تقرير تجريبي", content: "# عنوان\n- نقطة أولى\n- نقطة ثانية\n\nفقرة." }, ctx);
  assertEquals(result.ok, true, result.text);
  assertEquals(capture.uploads.length, 1);
  assertEquals(capture.uploads[0].mime, DOCX);
  assert(capture.uploads[0].filename.endsWith(".docx"), capture.uploads[0].filename);
  assert(zipHas(capture.uploads[0].bytes, "word/document.xml"), "the archive has no word/document.xml");
  const body = await unzipEntry(capture.uploads[0].bytes, "word/document.xml");
  assert(body.includes("تقرير تجريبي"), "the title is not in the document body");
  assert(body.includes("نقطة أولى"), "the bullet the user wrote is not in the document body");
  assertEquals(result.files?.length, 1);
  assert((result.files?.[0]?.url ?? "").startsWith("https://"));
});

Deno.test("document.word: empty content is refused, not built", async () => {
  const { ctx, capture } = stubCtx();
  const result = await runSkill("document.word", { title: "فارغ", content: "   " }, ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "no_content");
  assertEquals(capture.uploads.length, 0);
});

Deno.test("document.excel: builds a real xlsx with the user's rows", async () => {
  const { ctx, capture } = stubCtx();
  const result = await runSkill(
    "document.excel",
    { sheets: [{ name: "المبيعات", rows: [["الشهر", "القيمة"], ["يناير", 1200], ["فبراير", 980]] }] },
    ctx,
  );
  assertEquals(result.ok, true, result.text);
  assertEquals(capture.uploads[0].mime, XLSX);
  assert(zipHas(capture.uploads[0].bytes, "xl/workbook.xml"), "the archive has no xl/workbook.xml");
  const workbook = await unzipEntry(capture.uploads[0].bytes, "xl/workbook.xml");
  assert(workbook.includes("المبيعات"), "the sheet name is not in the workbook");
});

Deno.test("document.excel: a sheet with no rows is refused", async () => {
  const { ctx } = stubCtx();
  const result = await runSkill("document.excel", { sheets: [{ name: "فارغ", rows: [] }] }, ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "no_rows");
});

Deno.test("document.presentation: every slide the user gave is in the deck", async () => {
  const { ctx, capture } = stubCtx();
  const slides = [
    { title: "المشكلة", bullets: ["بطء: سببان", "تكلفة: ثلاثة أضعاف"] },
    { title: "الحل", bullets: ["أتمتة: خطوة أولى", "قياس: كل أسبوع"] },
  ];
  const result = await runSkill("document.presentation", { title: "عرض تجريبي", subtitle: "اختبار", slides }, ctx);
  assertEquals(result.ok, true, result.text);
  assertEquals(capture.uploads[0].mime, PPTX);
  assert(zipHas(capture.uploads[0].bytes, "ppt/presentation.xml"), "the archive has no ppt/presentation.xml");

  const parts = zipNames(capture.uploads[0].bytes).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name));
  let deck = "";
  for (const part of parts) deck += await unzipEntry(capture.uploads[0].bytes, part);
  for (const slide of slides) {
    assert(deck.includes(slide.title), `the deck dropped the slide «${slide.title}» (${parts.length} slides in the file)`);
    for (const bullet of slide.bullets) {
      assert(deck.includes(bullet.split(":")[0]), `the deck dropped «${bullet}» from «${slide.title}»`);
    }
  }
});

Deno.test("document.presentation: a single point becomes a statement slide, not a dropped one", async () => {
  const { ctx, capture } = stubCtx();
  const result = await runSkill(
    "document.presentation",
    {
      title: "عرض تجريبي",
      slides: [
        { title: "المشكلة", bullets: ["بطء التسليم: سببان"] },
        { title: "الحل", bullets: ["أتمتة"] },
        { title: "الخلاصة" },
      ],
    },
    ctx,
  );
  assertEquals(result.ok, true, result.text);
  const parts = zipNames(capture.uploads[0].bytes).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name));
  // A cover, one slide for each of the three the user gave, and a closing slide.
  assertEquals(parts.length, 5, `the deck has ${parts.length} slides`);
  let deck = "";
  for (const part of parts) deck += await unzipEntry(capture.uploads[0].bytes, part);
  for (const text of ["المشكلة", "بطء التسليم", "الحل", "أتمتة", "الخلاصة"]) {
    assert(deck.includes(text), `the deck dropped «${text}»`);
  }
});
Deno.test("document.presentation: no slides is refused", async () => {
  const { ctx } = stubCtx();
  const result = await runSkill("document.presentation", { title: "بلا شرائح", slides: [] }, ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "no_slides");
});

Deno.test("document.pdf: builds a real PDF with the Arabic font embedded", async () => {
  const { ctx, capture } = stubCtx();
  ctx.httpFetch = renderFetch();
  const result = await runSkill("document.pdf", { title: "ملف تجريبي", content: "# عنوان\n\nنص عربي للاختبار." }, ctx);
  assertEquals(result.ok, true, result.text);
  assertEquals(capture.uploads[0].mime, "application/pdf");
  assertEquals(text(capture.uploads[0].bytes.slice(0, 5)), "%PDF-");
  // The Amiri face is embedded, which is why a one-page Arabic PDF is not a few kilobytes.
  assert(capture.uploads[0].bytes.length > 100_000, `bytes=${capture.uploads[0].bytes.length}`);
});

Deno.test("document.word: a plain-text request builds a real .txt with his lines", async () => {
  const { ctx, capture } = stubCtx();
  const result = await runSkill(
    "document.word",
    { format: "txt", title: "ليلة الاختبار", content: "سطر أول\nسطر تاني\nسطر تالت" },
    ctx,
  );
  assertEquals(result.ok, true, result.text);
  assertEquals(capture.uploads.length, 1);
  assertEquals(capture.uploads[0].mime, "text/plain; charset=utf-8");
  assert(capture.uploads[0].filename.endsWith(".txt"), capture.uploads[0].filename);
  const body = new TextDecoder().decode(capture.uploads[0].bytes);
  assertEquals(body.trim().split("\n").length, 3);
  assert(body.includes("سطر تاني"));
  assert((result.files?.[0]?.url ?? "").startsWith("https://"));
});

Deno.test("document.word: a request with no title builds «ملف.docx» and calls it «مستند»", async () => {
  // The title is optional on purpose (99511247): «اعمل ملف نصي فيه 3 سطور» used to come back as a
  // question about the file's name. The existing missing-title test proves a .md still builds; this
  // one proves the two names the person actually sees when no title is given, and the schema that
  // says content is the only field the skill cannot invent.
  const { ctx, capture } = stubCtx();
  const result = await runSkill("document.word", { content: "# عنوان\n\nفقرة بلا عنوان للملف." }, ctx);
  assertEquals(result.ok, true, result.text);
  assertEquals(capture.uploads.length, 1);
  assertEquals(capture.uploads[0].filename, "ملف.docx");
  assertEquals(result.files?.[0]?.name, "ملف.docx");
  assert(result.text.includes("«مستند»"), `the reply must call it «مستند» when no title is given: ${result.text}`);
  const body = await unzipEntry(capture.uploads[0].bytes, "word/document.xml");
  assert(body.includes("مستند"), "the fallback title is not in the document body");
  assert(body.includes("فقرة بلا عنوان للملف."), "the text he sent is not in the document body");

  const schema = skillAgentTools().find((tool) => tool.name === "document.word")?.inputSchema as { required?: string[] } | undefined;
  assertEquals(schema?.required, ["content"], "the planner must be told content is the only required field");
});

Deno.test("document.word: markdown and a missing title both work, empty text is still refused", async () => {
  const { ctx, capture } = stubCtx();
  const markdown = await runSkill("document.word", { format: "md", content: "# عنوان\n\nفقرة." }, ctx);
  assertEquals(markdown.ok, true, markdown.text);
  assert(capture.uploads[0].filename.endsWith(".md"), capture.uploads[0].filename);
  const empty = await runSkill("document.word", { format: "txt", content: "   " }, ctx);
  assertEquals(empty.ok, false);
  assertEquals(empty.refused, "no_content");
  assertEquals(capture.uploads.length, 1);
});

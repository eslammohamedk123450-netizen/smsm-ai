// CV family. The rule these share is that nothing may be invented, and every refusal here is about
// not writing a CV out of thin air.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runSkill } from "../runner.ts";
import { stubCtx, zipHas } from "./_stub.ts";

const DETAILS = "اسمي أحمد، محاسب في شركة صغيرة منذ ٢٠٢١، بكالوريوس تجارة، أعرف Excel وأعمل على التقارير الشهرية.";
const CV_TEXT = "# أحمد\nالقاهرة\n## الهدف\nمحاسب\n## الخبرة\n- محاسب منذ ٢٠٢١\n## المهارات\n- Excel";
const AD = "مطلوب محاسب خبرة سنتين على الأقل في التقارير المالية، إجادة Excel، والعمل ضمن فريق.";

Deno.test("cv.write: writes the CV as a Word file and keeps the model's text in the turn", async () => {
  const { ctx, capture } = stubCtx(CV_TEXT);
  const result = await runSkill("cv.write", { details: DETAILS }, ctx);
  assertEquals(result.ok, true, result.text);
  assert(result.text.includes("أحمد"), "the CV text did not come back in the turn");
  assertEquals(capture.uploads.length, 1);
  assert(capture.uploads[0].filename.endsWith(".docx"), capture.uploads[0].filename);
  assert(zipHas(capture.uploads[0].bytes, "word/document.xml"));
  assert(capture.systems[0].includes("لا تضف جهة عمل"), "the no-invention CV rule is missing");
});

Deno.test("cv.write: thin details are refused instead of padded out", async () => {
  const { ctx, capture } = stubCtx(CV_TEXT);
  const result = await runSkill("cv.write", { details: "اسمي أحمد" }, ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "no_details");
  assertEquals(capture.calls, 0);
});

Deno.test("cv.match: needs both texts, and answers in the turn with no file", async () => {
  const { ctx } = stubCtx("المطابق: 2 من 4 متطلبات.");
  const missing = await runSkill("cv.match", { cv: CV_TEXT, job_ad: "قصير" }, ctx);
  assertEquals(missing.ok, false);
  assertEquals(missing.refused, "missing_pair");

  const { ctx: full, capture } = stubCtx("المطابق: 2 من 4 متطلبات.");
  const result = await runSkill("cv.match", { cv: CV_TEXT, job_ad: AD }, full);
  assertEquals(result.ok, true, result.text);
  assertEquals(result.text, "المطابق: 2 من 4 متطلبات.");
  assertEquals(capture.uploads.length, 0, "a text-only skill wrote a file");
});

Deno.test("cv.tailor: reorders the user's own CV into a file and lists what is missing", async () => {
  const { ctx, capture } = stubCtx(`${CV_TEXT}\n## نواقص\n- خبرة سنتين\n- فريق\n- تقارير مالية`);
  const result = await runSkill("cv.tailor", { cv: CV_TEXT, job_ad: AD }, ctx);
  assertEquals(result.ok, true, result.text);
  assertEquals(capture.uploads.length, 1);
  assert(capture.uploads[0].filename.endsWith(".docx"), capture.uploads[0].filename);
  assert(capture.systems[0].includes("لا تنقل أي مهارة أو أداة من الإعلان"), "the no-copying rule is missing");
});

// The gate for the PDF edit skill, ported from the upstream pdf skill: merge, rotate and metadata
// read are the three operations our writer never had. The test is written before the skill exists.
import assert from "node:assert/strict";
import { getSkill } from "../registry.ts";

const ID = "document.pdf_edit";

function tinyPdf(): Uint8Array {
  // A minimal one-page PDF, hand-written so the test needs no library to build its input.
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
    "4 0 obj\n<< /Length 44 >>\nstream\nBT /F1 12 Tf 20 100 Td (Page one) Tj ET\nendstream\nendobj\n",
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const object of objects) {
    offsets.push(pdf.length);
    pdf += object;
  }
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

Deno.test("document.pdf_edit: exists and only advertises what it can do", () => {
  const skill = getSkill(ID);
  assert.ok(skill, `${ID} is not registered`);
  assert.equal(skill!.effect, "read");
  const actions = (skill!.props.action as { enum?: string[] }).enum ?? [];
  for (const action of ["merge", "rotate", "metadata"]) assert.ok(actions.includes(action), `${action} missing`);
});

Deno.test("document.pdf_edit: merging two one-page PDFs gives one file with two pages", async () => {
  const { mergePdfs } = await import("../lib/pdf_edit.ts");
  const merged = await mergePdfs([tinyPdf(), tinyPdf()]);
  const { PDFDocument } = await import("npm:pdf-lib@1.17.1");
  const parsed = await PDFDocument.load(merged);
  assert.equal(parsed.getPageCount(), 2);
});

Deno.test("document.pdf_edit: rotating every page turns it 90 degrees and keeps the page count", async () => {
  const { rotatePdf } = await import("../lib/pdf_edit.ts");
  const rotated = await rotatePdf(tinyPdf(), 90);
  const { PDFDocument } = await import("npm:pdf-lib@1.17.1");
  const parsed = await PDFDocument.load(rotated);
  assert.equal(parsed.getPageCount(), 1);
  assert.equal(parsed.getPage(0).getRotation().angle, 90);
});

Deno.test("document.pdf_edit: metadata read reports the page count and never invents a title", async () => {
  const { readPdfMetadata } = await import("../lib/pdf_edit.ts");
  const info = await readPdfMetadata(tinyPdf());
  assert.equal(info.pages, 1);
  assert.equal(info.title, null);
});

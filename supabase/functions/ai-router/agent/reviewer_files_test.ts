// supabase/functions/ai-router/agent/reviewer_files_test.ts
//
// The reviewer must be able to see the file the writer read.
//
// The defect this suite pins, measured 21 Dec on T4: the writer read a PDF invoice, answered with the
// invoice's total and due date, and the reviewer refused it for "figures without any supporting
// evidence" because the file was not in the block it was given. Every test here fails if the files stop
// reaching the reviewer, and the last one fails if the reviewer's message stops carrying the block.
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { boundedDocumentEvidence, REVIEWER_DOCUMENT_LIMIT } from "./reviewer_files.ts";

Deno.test("a turn with no file adds nothing to the reviewer's message", () => {
  assertEquals(boundedDocumentEvidence([]).text, "");
  assertEquals(boundedDocumentEvidence(null).text, "");
  assertEquals(boundedDocumentEvidence([{ name: "invoice.pdf", text: "   " }]).text, "");
  assertEquals(boundedDocumentEvidence(undefined).names, []);
});

Deno.test("the file's name and its figures reach the reviewer, and the block says the file is the source", () => {
  const block = boundedDocumentEvidence([
    { name: "invoice-2026-12.pdf", text: "المبلغ الإجمالي: 51,300 جنيه\nآخر ميعاد للسداد: 20 ديسمبر 2026" },
  ]);
  assertEquals(block.truncated, false);
  assertEquals(block.names, ["invoice-2026-12.pdf"]);
  assert(block.text.includes("invoice-2026-12.pdf"), block.text);
  assert(block.text.includes("51,300"), "the figure the writer read is not in the reviewer's block");
  assert(block.text.includes("20 ديسمبر 2026"), "the date the writer read is not in the reviewer's block");
  // The clause that stops the T4 refusal: the file is the evidence, so a tool is not the fix.
  assert(/is grounded by that file/u.test(block.text), "the block does not say the file grounds its own figures");
  assert(/Do not ask for a tool to read it again/u.test(block.text), "the block does not stop the reviewer asking for a tool it does not need");
});

Deno.test("a long file is cut and the cut is stated, never dropped", () => {
  const long = "x".repeat(REVIEWER_DOCUMENT_LIMIT * 2) + "المبلغ الإجمالي: 51,300 جنيه";
  const block = boundedDocumentEvidence([{ name: "long.pdf", text: long }]);
  assertEquals(block.truncated, true, "a file over the budget was not marked as cut");
  assert(block.text.includes("long.pdf"), "the file was dropped instead of cut");
  assert(/the rest of this file is not shown/u.test(block.text), "the cut is silent");
  assert(/The file was read/u.test(block.text), "the block reads as if the file was never read");
  assertEquals(block.text.includes("51,300"), false, "the test file's tail was kept, so this case proves nothing");
});

Deno.test("one long file cannot push a second file out of the reviewer's view", () => {
  const block = boundedDocumentEvidence([
    { name: "first.pdf", text: "a".repeat(REVIEWER_DOCUMENT_LIMIT) },
    { name: "second.pdf", text: "المبلغ الإجمالي: 51,300 جنيه" },
  ]);
  assertEquals(block.names, ["first.pdf", "second.pdf"]);
  assert(block.text.includes("first.pdf"), block.text.slice(0, 200));
  assert(block.text.includes("second.pdf"), "the second file was dropped because the first was long");
  assert(block.text.includes("51,300"), "the second file's figure never reached the reviewer");
  assertEquals(block.truncated, true);
});

Deno.test("many files stay under the ceiling, and every one of them is still named", () => {
  const files = Array.from({ length: 20 }, (_, index) => ({
    name: `file-${index + 1}.pdf`,
    text: "x".repeat(3000),
  }));
  const block = boundedDocumentEvidence(files);
  // The share alone would be 600 per file here, 12,000 in total: the ceiling is enforced on the
  // assembled block, not on each file before it.
  assert(
    block.text.length <= REVIEWER_DOCUMENT_LIMIT,
    `the block is ${block.text.length} characters, over the ${REVIEWER_DOCUMENT_LIMIT} ceiling`,
  );
  assertEquals(block.names.length, 20);
  assertEquals(block.truncated, true, "a block that was cut says it was whole");
  assert(/it was cut to the reviewer's budget/u.test(block.text), "the block's own cut is silent");
  assert(block.text.includes("file-1.pdf"), "the first file is missing");
  assert(block.text.includes("file-20.pdf"), "the last file is missing from the names");
});

Deno.test("a cut files block is recorded on the turn, not only in the prompt", async () => {
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  assertEquals(
    source.includes("if (filesBlock.truncated) evidenceTruncated = true;"),
    true,
    "a short files block leaves evidence_truncated false, so the row reads as a reviewer that saw everything",
  );
});

Deno.test("the reviewer's message carries the files block, beside the tool evidence and the memory", async () => {
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  assertEquals(
    source.includes("${filesEvidenceForReviewer}"),
    true,
    "the reviewer's message does not carry the files this turn read",
  );
  assertEquals(
    source.includes("const filesBlock = boundedDocumentEvidence("),
    true,
    "the files block is built from somewhere other than this turn's files",
  );
  assertEquals(
    source.includes("const filesEvidenceForReviewer = filesBlock.text;"),
    true,
    "the block's text is not what reaches the reviewer's message",
  );
});

import { documentEnvelope, readDocumentEnvelope, TURN_DOCUMENT_MAX_CHARS, turnDocumentBlock } from "./document_store.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const TURN = `<<solina-file name="فاتورة-النور.pdf">>\nفاتورة شركة النور\nالمبلغ الإجمالي: 51300 جنيه\nآخر ميعاد للسداد: 20 ديسمبر 2026\n<</solina-file>>\nخد الملف ده ولخصه: المبلغ الإجمالي وآخر ميعاد للسداد`;

Deno.test("the file a turn carried is the turn's source, in the channel's envelope", () => {
  const read = readDocumentEnvelope(TURN);
  assert(read !== null, "the envelope was not read");
  assert(read!.name === "فاتورة-النور.pdf", `wrong name: ${read!.name}`);
  assert(read!.text.includes("51300"), "the amount is not in the file text");
  assert(!read!.stripped.includes("solina-file"), "the envelope was left in the sentence");

  const block = turnDocumentBlock({ name: read!.name, text: read!.text, refLine: "[ملف «فاتورة-النور.pdf» اتخزن — solina-doc:doc-1]" });
  assert(block.includes('<<solina-file name="فاتورة-النور.pdf">>'), `the block is not the channel's shape: ${block}`);
  assert(block.includes("51300"), "the amount did not reach the prompt block");
  assert(block.includes("solina-doc:doc-1"), "the reference line was dropped");
});

Deno.test("a long file is cut and the cut is stated in the block", () => {
  const long = "ا".repeat(30000);
  const block = turnDocumentBlock({ name: "تقرير.pdf", text: long });
  assert(
    block.includes(`shown="${TURN_DOCUMENT_MAX_CHARS}" of="30000"`),
    `the cut is not stated: ${block.slice(0, 120)}`,
  );
});

Deno.test("a turn with no file gets no document block", () => {
  assert(readDocumentEnvelope("الدولار بكام النهاردة") === null, "a price question was read as a file turn");
  assert(readDocumentEnvelope("إزيك") === null, "a greeting was read as a file turn");
  assert(documentEnvelope("x", "").includes("solina-file"), "the envelope helper changed shape");
});

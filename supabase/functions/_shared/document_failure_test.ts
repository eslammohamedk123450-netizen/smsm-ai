import { documentArrivedNotStored } from "./document_failure.ts";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("a file that arrived and could not be stored is said, not omitted", () => {
  const line = documentArrivedNotStored("تقرير.pdf");
  check(line.includes("تقرير.pdf"), "the file is named");
  check(line.includes("وصل فعلًا"), "it says the file arrived");
  check(line.includes("ما اتعرفش يتخزن"), "it says what failed");
  check(line.includes("متقولش إن مفيش ملف"), "it forbids the false sentence");
});

Deno.test("a nameless file still produces the fact", () => {
  const line = documentArrivedNotStored("");
  check(line.includes("الملف"), "a default name is used");
  check(line.includes("وصل فعلًا"), "the fact survives");
});

Deno.test("the router's document block has an else: the line is wired, not just defined", async () => {
  const source = await Deno.readTextFile(new URL("../ai-router/index.ts", import.meta.url));
  check(source.includes("documentArrivedNotStored("), "the line is never called");
  const at = source.indexOf("if (stored) {");
  check(at > 0, "the stored branch is gone");
  // The window used to be a fixed 2000 characters, and a change inside the stored branch pushed the
  // else out of it: the claim is that the else exists and sets the line, not that it sits within a
  // given number of characters. The branch is found by its own closing brace instead.
  const elseAt = source.indexOf("\n      } else {", at);
  check(elseAt > at, "the stored branch still has no else");
  const elseBlock = source.slice(elseAt, elseAt + 600);
  check(elseBlock.includes("documentArrivedNotStored("), "the else does not set the fact line");
});

Deno.test("the literal the files patch wrote is replaced, not kept beside the helper", async () => {
  const source = await Deno.readTextFile(new URL("../ai-router/index.ts", import.meta.url));
  // The sentence said the file could not be opened or read, and it ended in a reply of ours. The
  // fact is that it could not be stored, and the words are hers. If the literal comes back beside
  // the helper, there are two answers to one question and one of them is wrong.
  check(!source.includes("مش قادرة أفتحه أو أقراه"), "the old literal sentence is back in the router");
});

Deno.test("a file sent in this message says so, so the model has no gap to fill", async () => {
  const { turnDocumentBlock } = await import("./document_store.ts");
  const block = turnDocumentBlock({
    name: "فاتورة-النور.pdf",
    text: "فاتورة كهرباء — المبلغ 412 جنيه",
    sentInThisMessage: true,
  });
  check(block.includes("بعت الملف «فاتورة-النور.pdf» في الرسالة دي"), "the block does not say the person sent it");
  check(block.includes("412"), "the content is not in the block");
  check(block.includes("مش على إنه هيبعته تاني"), "the block does not close the ask-again gap");
  const stored = turnDocumentBlock({ name: "قديم.pdf", text: "نص", refLine: "[ملف اتخزن]" });
  check(!stored.includes("في الرسالة دي"), "a stored file is described as sent in this message");
});

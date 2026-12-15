// supabase/functions/_shared/documents_delivery_test.ts
import { assertEquals, assert } from "jsr:@std/assert@1";
import { documentsDeliveryTool, documentReference, defaultDocumentName, formatFrom } from "./documents_delivery.ts";
import { assertNoCommittingTool } from "./direct_loop.ts";

const ctx = { userId: "u-1", conversationId: "c-1", surface: "telegram", toolTexts: [] };

function tool(overrides: Partial<Parameters<typeof documentsDeliveryTool>[0]> = {}) {
  return documentsDeliveryTool({
    render: () => Promise.resolve(new Uint8Array([0x25, 0x50, 0x44, 0x46])),
    store: () => Promise.resolve({ ok: true }),
    ...overrides,
  });
}

Deno.test("the text becomes a stored file and the answer carries a reference the channel can send", async () => {
  const stored: string[] = [];
  const t = tool({ store: (path) => { stored.push(path); return Promise.resolve({ ok: true }); } });
  const result = await t.run({ format: "pdf", title: "ملخص الكتاب", content: "الإدارة ضرورة." }, ctx);
  assertEquals(result.ok, true);
  const data = result.data as { reference: string; name: string };
  assert(data.reference.startsWith("[ملخص الكتاب.pdf](solina-file:"), data.reference);
  assert(data.reference.includes(encodeURIComponent("u-1/files/")), data.reference);
  assertEquals(stored.length, 1);
  assert(stored[0].endsWith(".pdf"), stored[0]);
});

Deno.test("the format he asked for is the format that arrives", async () => {
  const seen: string[] = [];
  const t = tool({
    render: (format) => { seen.push(format); return Promise.resolve(new Uint8Array([1, 2, 3])); },
    store: (path) => Promise.resolve({ ok: path.endsWith(".docx") }),
  });
  const result = await t.run({ format: "word", title: "خطاب", content: "نص" }, ctx);
  assertEquals(seen, ["docx"]);
  assertEquals(result.ok, true);
  const data = result.data as { name: string };
  assertEquals(data.name, "خطاب.docx");
});

Deno.test("a format this build cannot produce says so, and says what it can do instead", async () => {
  let rendered = 0;
  const t = tool({ render: () => { rendered += 1; return Promise.resolve(new Uint8Array([1])); } });
  const result = await t.run({ format: "excel", title: "أرقام", content: "1,2,3" }, ctx);
  assertEquals(result.ok, false);
  assertEquals(result.code, "unsupported_xlsx");
  assert(String(result.sentence).includes("PDF"), String(result.sentence));
  assertEquals(rendered, 0, "an unsupported format must not render anything");
});

Deno.test("the file is stored under the account's own prefix, never anywhere else", async () => {
  const t = tool();
  const result = await t.run({ format: "pdf", title: "x", content: "y" }, { ...ctx, userId: "f980820b-f59d-453c-9df8-2b9afc695c74" });
  const data = result.data as { reference: string };
  assert(data.reference.includes(encodeURIComponent("f980820b-f59d-453c-9df8-2b9afc695c74/files/")), data.reference);
});

Deno.test("a render that fails is a failed step, and nothing is promised", async () => {
  const t = tool({ render: () => Promise.reject(new Error("font fetch failed")) });
  const result = await t.run({ format: "pdf", title: "x", content: "y" }, ctx);
  assertEquals(result.ok, false);
  assertEquals(result.code, "render_failed");
  assert(!String(result.sentence ?? "").includes("solina-file:"), "a failed render must not hand back a reference");
});

Deno.test("a store that refuses is a failed step, not a reference to a file that is not there", async () => {
  const t = tool({ store: () => Promise.resolve({ ok: false }) });
  const result = await t.run({ format: "pdf", title: "x", content: "y" }, ctx);
  assertEquals(result.ok, false);
  assertEquals(result.code, "store_failed");
});

Deno.test("no content, no file", async () => {
  let rendered = 0;
  const t = tool({ render: () => { rendered += 1; return Promise.resolve(new Uint8Array([1])); } });
  const result = await t.run({ format: "pdf", title: "x", content: "   " }, ctx);
  assertEquals(result.ok, false);
  assertEquals(result.code, "empty_content");
  assertEquals(rendered, 0);
});

Deno.test("the tool is on the inside of the line: his account, no destination, nothing sent to anyone", () => {
  const t = tool();
  assertEquals(t.kind, "write-own");
  assertNoCommittingTool([t]);
  assert(!t.args.includes("to"), "the tool must not take a recipient");
  assert(!t.args.includes("url"), "the tool must not take a destination");
});

Deno.test("the reference shape is the one files.ts parses, and the name carries the extension", () => {
  assertEquals(documentReference("a.pdf", "u-1/files/x.pdf"), "[a.pdf](solina-file:u-1%2Ffiles%2Fx.pdf)");
  assertEquals(defaultDocumentName("  ملخص / الكتاب  ", "pdf"), "ملخص الكتاب.pdf");
  assertEquals(defaultDocumentName("", "docx"), "ملف.docx");
});

Deno.test("a format is read from the word he used, in either language", () => {
  assertEquals(formatFrom("PDF"), "pdf");
  assertEquals(formatFrom("وورد"), "docx");
  assertEquals(formatFrom(".xlsx"), "xlsx");
  assertEquals(formatFrom("بوربوينت"), "pptx");
  assertEquals(formatFrom("something-else"), null);
});

Deno.test("a produced file is recorded where documents live, and the id comes back with the reference", async () => {
  const recorded: { name: string; mime: string; chars: number; conversationId: string | null }[] = [];
  const t = documentsDeliveryTool({
    render: () => Promise.resolve(new Uint8Array([1, 2, 3])),
    store: () => Promise.resolve({ ok: true }),
    record: (input) => {
      recorded.push({ name: input.name, mime: input.mime, chars: input.chars, conversationId: input.conversationId });
      return Promise.resolve("doc-1");
    },
  });
  const result = await t.run({ format: "pdf", title: "ملخص", content: "نص عربي" }, ctx);
  assertEquals(result.ok, true);
  assertEquals((result.data as { documentId: string }).documentId, "doc-1");
  assertEquals(recorded.length, 1);
  assertEquals(recorded[0].name, "ملخص.pdf");
  assertEquals(recorded[0].mime, "application/pdf");
  assertEquals(recorded[0].chars, "نص عربي".length);
  assertEquals(recorded[0].conversationId, "c-1");
});

Deno.test("a record that fails costs the pointer, not the file", async () => {
  const t = documentsDeliveryTool({
    render: () => Promise.resolve(new Uint8Array([1, 2, 3])),
    store: () => Promise.resolve({ ok: true }),
    record: () => Promise.reject(new Error("insert failed")),
  });
  const result = await t.run({ format: "docx", title: "خطاب", content: "نص" }, ctx);
  assertEquals(result.ok, true);
  const data = result.data as { documentId: string | null; reference: string };
  assertEquals(data.documentId, null);
  assert(data.reference.includes("solina-file:"), data.reference);
});

Deno.test("a file whose pointer was lost says so in its own fields, not past a truncation", async () => {
  // Measured at 23:34: ok row, excerpt cut at 200 characters, documentId null past the cut. The file
  // was real and the pointer was not, and the row read as a success.
  const t = documentsDeliveryTool({
    render: () => Promise.resolve(new Uint8Array([1, 2, 3])),
    store: () => Promise.resolve({ ok: true }),
    record: () => Promise.reject(new Error("insert failed")),
  });
  const result = await t.run({ format: "pdf", title: "ملخص", content: "نص عربي" }, ctx);
  assertEquals(result.ok, true, "the file is his even when the pointer is not");
  assertEquals(result.fields?.recorded, false);
  assertEquals(result.fields?.document_id, null);
  assert(String(result.fields?.reference ?? "").includes("solina-file:"), "the reference is not in the fields");
});

Deno.test("a file whose pointer landed says so, with the id", async () => {
  const t = documentsDeliveryTool({
    render: () => Promise.resolve(new Uint8Array([1, 2, 3])),
    store: () => Promise.resolve({ ok: true }),
    record: () => Promise.resolve("doc-9"),
  });
  const result = await t.run({ format: "docx", title: "خطاب", content: "نص" }, ctx);
  assertEquals(result.fields?.recorded, true);
  assertEquals(result.fields?.document_id, "doc-9");
});

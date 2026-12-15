// The document builder's content gate.
//
// document.word and document.pdf are tools the model calls, and a model that could not reach what
// the person named can pass its own refusal as the document text. That sentence was written into a
// real PDF, named after the file the person asked for, and delivered as their file. The builder now
// asks one question of the text it is given: is this a document, or an answer about the request?
//
// This is a check on the argument the model chose to pass - the result of its decision - not a guess
// about the person's sentence, and that difference is the whole point of where it lives.
import { assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { DOCUMENT_SKILLS, isDocumentText, refusesToWrite } from "./documents.ts";

const word = DOCUMENT_SKILLS.find((skill) => skill.id === "document.word")!;
const pdf = DOCUMENT_SKILLS.find((skill) => skill.id === "document.pdf")!;

function ctx() {
  const uploads: Array<{ filename: string; bytes: Uint8Array }> = [];
  return {
    uploads,
    ctx: {
      upload: async ({ bytes, filename }: { bytes: Uint8Array; filename: string }) => {
        uploads.push({ filename, bytes });
        return { url: `https://storage.example/${encodeURIComponent(filename)}`, path: filename };
      },
    } as any,
  };
}

Deno.test("isDocumentText: only a refusal or an empty body is refused", () => {
  // No floor. A short document is a document: «اعمل ملف نصي فيه 3 سطور» must build three lines.
  assertEquals(isDocumentText("سطر أول\nسطر تاني\nسطر تالت"), true);
  assertEquals(isDocumentText("نص."), true);
  assertEquals(isDocumentText("# عنوان\n\nنص طويل كفاية لبناء ملف."), true);
  assertEquals(isDocumentText("   "), false);
  assertEquals(isDocumentText(""), false);
  assertEquals(isDocumentText("مش معايا وصول لأي درايف، فمش هقدر أعملك ملف من الملف اللي في الدرايف."), false);
  assertEquals(isDocumentText("لا أستطيع الوصول إلى ملفات درايف."), false);
  assertEquals(isDocumentText("I cannot access your Drive files, so I cannot create the document."), false);
  // A document that quotes a refusal inside it is still a document.
  assertEquals(isDocumentText("# شكوى عميل\n\nالعميل قال: مش قادر أدخل على الحساب. الرد المقترح إعادة تعيين كلمة السر."), true);
});

Deno.test("a refusal is not a document", () => {
  assertEquals(refusesToWrite("مش معايا وصول لأي درايف."), true);
  assertEquals(refusesToWrite("# تقرير\n\nنص سليم عن السوق."), false);
});

Deno.test("document.word refuses a refusal instead of building it", async () => {
  const { ctx: c, uploads } = ctx();
  const result = await word.run!({ content: "مش معايا وصول لأي درايف، فمش هقدر أعملك ملف من الملف اللي في الدرايف." }, c);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "not_a_document");
  assertEquals(uploads.length, 0, "nothing may be uploaded for a refusal");
});

Deno.test("document.pdf refuses a refusal instead of building it", async () => {
  const { ctx: c, uploads } = ctx();
  const result = await pdf.run!({ title: "تقرير", content: "I cannot access your Drive files, so I cannot create the document." }, c);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "not_a_document");
  assertEquals(uploads.length, 0);
});

Deno.test("a real document still builds, with one extension", async () => {
  const { ctx: c, uploads } = ctx();
  const result = await pdf.run!({ title: "تقرير المبيعات.pdf", content: "# تقرير المبيعات\n\nهذا نص المستند الكامل عن مبيعات الشهر الماضي وأرقامه." }, c);
  assertEquals(result.ok, true);
  assertEquals(uploads.length, 1);
  assertEquals(uploads[0].filename, "تقرير المبيعات.pdf");
  assertStringIncludes(String(result.text), "تم إنشاء ملف PDF");
});

Deno.test("a three-line text file builds: length is not evidence of intent", async () => {
  const { ctx: c, uploads } = ctx();
  const result = await word.run!({ title: "ثلاث سطور", content: "سطر أول\nسطر تاني\nسطر تالت", format: "txt" }, c);
  assertEquals(result.ok, true);
  assertEquals(uploads.length, 1);
  assertEquals(new TextDecoder().decode(uploads[0].bytes).trim(), "سطر أول\nسطر تاني\nسطر تالت");
});

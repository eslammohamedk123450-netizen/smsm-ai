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

Deno.test("the pdf skill asks the renderer for the file and delivers what comes back", async () => {
  const uploads: Array<{ filename: string; bytes: Uint8Array }> = [];
  const sent: any[] = [];
  const c = {
    httpFetch: async (_input: any, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body ?? "{}")));
      return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]), {
        status: 200,
        headers: { "Content-Type": "application/octet-stream" },
      });
    },
    upload: async ({ bytes, filename }: { bytes: Uint8Array; filename: string }) => {
      uploads.push({ filename, bytes });
      return { url: `https://storage.example/${encodeURIComponent(filename)}`, path: filename };
    },
  } as any;
  const result = await pdf.run!({ title: "تقرير المبيعات.pdf", content: "# تقرير المبيعات\n\nهذا نص المستند الكامل عن مبيعات الشهر الماضي وأرقامه." }, c);
  assertEquals(result.ok, true);
  assertEquals(uploads.length, 1);
  assertEquals(uploads[0].filename, "تقرير المبيعات.pdf");
  assertEquals(new TextDecoder().decode(uploads[0].bytes), "%PDF-");
  assertEquals(sent.length, 1);
  assertEquals(sent[0].format, "pdf");
  assertStringIncludes(String(result.text), "تم إنشاء ملف PDF");
});

Deno.test("a three-line text file builds: length is not evidence of intent", async () => {
  const { ctx: c, uploads } = ctx();
  const result = await word.run!({ title: "ثلاث سطور", content: "سطر أول\nسطر تاني\nسطر تالت", format: "txt" }, c);
  assertEquals(result.ok, true);
  assertEquals(uploads.length, 1);
  assertEquals(new TextDecoder().decode(uploads[0].bytes).trim(), "سطر أول\nسطر تاني\nسطر تالت");
});

// The renderer is a function of its own now, reached over HTTP. That hop is a new way for the PDF
// skill to fail - unreachable, slow, refusing - and every one of those has to reach the person as a
// sentence in the turn. A tool call that never returns is the one outcome that must not happen.
function renderCtx(httpFetch: (input: any, init?: RequestInit) => Promise<Response>) {
  return {
    uploads: [] as Array<{ filename: string; bytes: Uint8Array }>,
    ctx: {
      httpFetch,
      upload: async ({ bytes, filename }: { bytes: Uint8Array; filename: string }) => {
        return { url: `https://storage.example/${encodeURIComponent(filename)}`, path: filename };
      },
    } as any,
  };
}

Deno.test("a renderer that answers 500 gives the person a sentence, not a hang", async () => {
  const { ctx } = renderCtx(async () => new Response("render_failed: boom", { status: 500 }));
  const result: any = await pdf.run!({ title: "تقرير", content: "نص المستند الكامل." }, ctx);
  assertEquals(result.ok, false);
  assertStringIncludes(result.text, "تعذّر بناء الملف");
  assertEquals(result.refused, "render_failed");
});

Deno.test("a renderer that never answers is a timeout sentence, not a stuck turn", async () => {
  const { ctx } = renderCtx(async () => {
    const error = new Error("The operation timed out.");
    error.name = "TimeoutError";
    throw error;
  });
  const result: any = await pdf.run!({ title: "تقرير", content: "نص المستند الكامل." }, ctx);
  assertEquals(result.ok, false);
  assertStringIncludes(result.text, "وقت أطول من المسموح");
  assertEquals(result.refused, "render_timeout");
});

Deno.test("when the renderer answers with bytes, they become the file the person gets", async () => {
  const seen: Array<{ url: string; body: any }> = [];
  const { ctx } = renderCtx(async (input: any, init?: RequestInit) => {
    seen.push({ url: String(input), body: JSON.parse(String(init?.body ?? "{}")) });
    return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
      status: 200,
      headers: { "Content-Type": "application/octet-stream" },
    });
  });
  const result: any = await pdf.run!({ title: "تقرير", content: "نص المستند الكامل." }, ctx);
  assertEquals(result.ok, true);
  assertEquals(seen.length, 1);
  assertStringIncludes(seen[0].url, "/functions/v1/document-render");
  assertEquals(seen[0].body.format, "pdf");
  assertEquals(seen[0].body.title, "تقرير");
  assertEquals(result.files[0].bytes, 4);
});

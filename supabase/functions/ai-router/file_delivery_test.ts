import { assert, assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { chatRouteCanWrite, claimsFileCreated, deliverFile, guardFileClaims, requestedFileKind } from "./file_delivery.ts";
import { pdf, word } from "./skills/lib/documents.ts";
import { unzipEntry, zipHas } from "./skills/tests/_stub.ts";

// The reply the deployed app gave on Dec 9: a file claim and a link nothing serves.
const OBSERVED = "لقد قمت بإنشاء ملف Word فعلي بعنوان فوائد المشي الصباحي.\nيمكنك تحميله من هنا: [morning_walk_benefits.docx](sandbox:/morning_walk_benefits.docx)";

Deno.test("the observed fake reply loses its link and its claim, and says no file exists", () => {
  const out = guardFileClaims(OBSERVED, [], "اعمللي ملف وورد عن فوائد المشي");
  assert(out.changed);
  assertEquals(out.reason, "claim_without_file");
  assert(!/sandbox:/i.test(out.text), out.text);
  assert(!out.text.includes("قمت بإنشاء ملف"), out.text);
  assertStringIncludes(out.text, "ما اتعملش ملف فعلي");
});

Deno.test("english reply: claim and sandbox link are stripped, plain English note added", () => {
  const out = guardFileClaims("I've created a Word document for you. Download: [a.docx](sandbox:/a.docx)", [], "make me a word file");
  assert(!/sandbox:/i.test(out.text));
  assertStringIncludes(out.text, "no real file was created");
});

Deno.test("a denial is not a claim, ordinary text is untouched", () => {
  assertEquals(claimsFileCreated("I cannot create files from this chat yet."), false);
  assertEquals(claimsFileCreated("لا أستطيع إنشاء ملف Word من هنا."), false);
  const plain = "الترجمة: Good morning, my friend.";
  const out = guardFileClaims(plain, [], plain);
  assertEquals(out.text, plain);
  assertEquals(out.changed, false);
});

Deno.test("with a real file the sandbox link becomes the real link", () => {
  const file = { name: "morning_walk_benefits.docx", url: "https://storage.example/x/morning_walk_benefits.docx?token=1" };
  const out = guardFileClaims(OBSERVED, [file], "ملف وورد");
  assertEquals(out.reason, "file_attached");
  assert(!/sandbox:/i.test(out.text));
  assertStringIncludes(out.text, file.url);
});

Deno.test("a file claim with a non-https link is not trusted as real", () => {
  const out = guardFileClaims("تم إنشاء ملف Word", [{ name: "a.docx", url: "sandbox:/a.docx" }]);
  assertEquals(out.reason, "claim_without_file");
});

Deno.test("requestedFileKind reads the person's words", () => {
  assertEquals(requestedFileKind("اعمللي ملف وورد عن فوائد المشي"), "docx");
  assertEquals(requestedFileKind("make a PDF report on sleep"), "pdf");
  assertEquals(requestedFileKind("اعمل جدول اكسل للميزانية"), "xlsx");
  assertEquals(requestedFileKind("ترجم الجملة دي للانجليزي"), null);
  assertEquals(chatRouteCanWrite("xlsx"), false);
});

Deno.test("deliverFile writes real docx bytes and returns the link the upload gave", async () => {
  const uploads: Array<{ filename: string; bytes: Uint8Array }> = [];
  const file = await deliverFile("docx", "# فوائد المشي الصباحي\n\n- يقوي القلب\n- يحسن المزاج\n\nالمشي كل صباح عادة بسيطة.", {
    word, pdf,
    upload: async ({ bytes, filename }) => { uploads.push({ bytes, filename }); return { url: `https://storage.example/${encodeURIComponent(filename)}`, path: filename }; },
  });
  assert(file);
  assert(file.url.startsWith("https://"));
  assertEquals(uploads.length, 1);
  assert(zipHas(uploads[0].bytes, "word/document.xml"));
  assertStringIncludes(await unzipEntry(uploads[0].bytes, "word/document.xml"), "يقوي القلب");
});

Deno.test("deliverFile returns null when the upload fails, so the guard says no file", async () => {
  const file = await deliverFile("docx", "# عنوان\n\nنص طويل كفاية لبناء ملف.", {
    word, pdf, upload: async () => { throw new Error("storage down"); },
  });
  assertEquals(file, null);
  assertEquals(await deliverFile("xlsx", "# عنوان\n\nنص طويل كفاية لبناء ملف.", { word, pdf, upload: async () => ({ url: "https://x", path: "x" }) }), null);
});

// End to end over real HTTP: the file is written, served, fetched back through the link in the
// reply, and the bytes are read. Nothing here trusts the reply text.
Deno.test("end to end: the link in the guarded reply downloads a real docx; xlsx gets the honest note", async () => {
  const store = new Map<string, Uint8Array>();
  const server = Deno.serve({ port: 0, onListen() {} }, (req) => {
    const bytes = store.get(new URL(req.url).pathname);
    return bytes ? new Response(bytes as unknown as BodyInit, { headers: { "content-type": "application/octet-stream" } }) : new Response("no", { status: 404 });
  });
  const base = `http://127.0.0.1:${(server.addr as Deno.NetAddr).port}`;
  const upload = async ({ bytes, filename }: { bytes: Uint8Array; filename: string }) => {
    const path = `/${crypto.randomUUID()}/${encodeURIComponent(filename)}`;
    store.set(path, bytes);
    return { url: `${base}${path}`, path };
  };
  try {
    const modelReply = "# فوائد المشي الصباحي\n\n- يقوي القلب\n- يحسن المزاج\n\nالمشي عشر دقائق كل صباح يفرق.";
    const file = await deliverFile("docx", modelReply, { word, pdf, upload });
    assert(file);
    const reply = guardFileClaims(`${modelReply}\n\nلقد قمت بإنشاء ملف Word فعلي: [x.docx](sandbox:/x.docx)`, [file], "ملف وورد");
    const link = /\]\((http[^)]+)\)/.exec(reply.text)?.[1];
    assert(link, reply.text);
    assert(!/sandbox:/.test(reply.text));
    const res = await fetch(link);
    assertEquals(res.status, 200);
    const bytes = new Uint8Array(await res.arrayBuffer());
    assert(zipHas(bytes, "word/document.xml"));
    assertStringIncludes(await unzipEntry(bytes, "word/document.xml"), "يحسن المزاج");
    const pdfFile = await deliverFile("pdf", modelReply, { word, pdf, upload });
    assert(pdfFile);
    const pdfBytes = new Uint8Array(await (await fetch(pdfFile.url)).arrayBuffer());
    assertEquals(new TextDecoder().decode(pdfBytes.slice(0, 5)), "%PDF-");
    assertEquals(await deliverFile("xlsx", modelReply, { word, pdf, upload }), null);
    const refusal = guardFileClaims("تم إنشاء ملف Excel لك.", [], "اعمل ملف اكسل");
    assertStringIncludes(refusal.text, "ما اتعملش ملف فعلي");
  } finally {
    await server.shutdown();
  }
});

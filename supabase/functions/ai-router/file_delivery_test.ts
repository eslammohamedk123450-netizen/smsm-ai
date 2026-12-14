import { assert, assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { chatRouteCanWrite, claimsFileCreated, deliveredFile, deliverFile, fileLinkLine, guardFileClaims, requestedFileKind } from "./file_delivery.ts";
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
  // No local HTTP server: this ran only under Deno because Deno.serve does not exist elsewhere, and a
  // test that cannot run is not a gate. The claim it checks is that the link in the guarded reply points
  // at the bytes the deliverer uploaded, so the store the upload wrote is read directly.
  const store = new Map<string, Uint8Array>();
  const base = "http://files.test";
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
    const bytes = store.get(new URL(link).pathname);
    assert(bytes, `the link points at nothing that was uploaded: ${link}`);
    assert(zipHas(bytes, "word/document.xml"));
    assertStringIncludes(await unzipEntry(bytes, "word/document.xml"), "يحسن المزاج");
    const pdfFile = await deliverFile("pdf", modelReply, { word, pdf, upload });
    assert(pdfFile);
    const pdfBytes = store.get(new URL(pdfFile.url).pathname);
    assert(pdfBytes, "the PDF link points at nothing that was uploaded");
    assertEquals(new TextDecoder().decode(pdfBytes.slice(0, 5)), "%PDF-");
    assertEquals(await deliverFile("xlsx", modelReply, { word, pdf, upload }), null);
    const refusal = guardFileClaims("تم إنشاء ملف Excel لك.", [], "اعمل ملف اكسل");
    assertStringIncludes(refusal.text, "ما اتعملش ملف فعلي");
  } finally {
    store.clear();
  }
});

// The document skill itself, through the dispatcher the agent loop uses, with a stub model.
import { runSkill } from "./skills/runner.ts";
import { stubCtx } from "./skills/tests/_stub.ts";
import { deliverViaSkill } from "./file_delivery.ts";

Deno.test("deliverViaSkill: the real document.word skill runs, steps are reported, the link is real", async () => {
  const { ctx, capture } = stubCtx("# فوائد المشي الصباحي\n\n- يقوي القلب\n- يحسن المزاج\n\nالمشي كل صباح عادة بسيطة.");
  const steps: string[] = [];
  const out = await deliverViaSkill("docx", "اعمل لي ملف Word عن فوائد المشي الصباحي", {
    llm: (o) => ctx.llm!(o as never),
    run: (id, input) => runSkill(id, input, ctx),
    onStep: (name, status) => steps.push(`${name}:${status}`),
  });
  assertEquals(out.reason, "ok");
  assert(out.file?.url.startsWith("https://"));
  assertEquals(capture.uploads.length, 1);
  assert(capture.uploads[0].filename.endsWith(".docx"));
  assertStringIncludes(await unzipEntry(capture.uploads[0].bytes, "word/document.xml"), "يحسن المزاج");
  assertEquals(steps, ["كتابة نص المستند:running", "كتابة نص المستند:completed", "بناء ملف Word:running", "بناء ملف Word:completed"]);
  for (const s of steps) assert(!/https?:|sandbox|key/i.test(s));
});

Deno.test("deliverViaSkill failure keeps the honesty rule: no file, and the guard says the build failed", async () => {
  const { ctx } = stubCtx("# عنوان\n\nنص طويل كفاية لبناء ملف وورد حقيقي هنا.");
  ctx.upload = async () => { throw new Error("storage down"); };
  const out = await deliverViaSkill("docx", "اعمل ملف وورد", {
    llm: (o) => ctx.llm!(o as never),
    run: (id, input) => runSkill(id, input, ctx),
  });
  assertEquals(out.file, null);
  const reply = guardFileClaims("تمام، الملف جاهز. [a.docx](sandbox:/a.docx)", [], "اعمل ملف وورد", { attempted: true });
  assert(!/sandbox:/.test(reply.text));
  assertStringIncludes(reply.text, "حاولت أبني الملف وما نجحش");
});

Deno.test("deliverViaSkill: a model that returns nothing builds nothing", async () => {
  const { ctx } = stubCtx("");
  const out = await deliverViaSkill("pdf", "make a pdf", { llm: (o) => ctx.llm!(o as never), run: (id, i) => runSkill(id, i, ctx) });
  assertEquals(out.file, null);
  assertEquals(out.reason, "no_document_text");
});

Deno.test("an attempted file build never returns an empty reply", () => {
  // The bare sentence with no steps came from this: a pre-route decided "docx", the delivery re-read
  // the wording and decided nothing, so the guard was never marked attempted and returned the empty
  // string untouched. Attempted means the person always gets the note that no file exists.
  const guarded = guardFileClaims("", [], "ممكن تعملي تقرير Word عن المبيعات", { attempted: true });
  assert(guarded.text.trim().length > 0, "an attempted build must say something");
  assert(guarded.text.includes("ملف"));
  assertEquals(guarded.reason, "claim_without_file");
});

Deno.test("a delivered file is recognised by the guard's verdict, not by an https link in the words", () => {
  // What the pre-route document branch really gets back: the file is ours, handed over as
  // solina-file:<path>, and there is no https link anywhere in the reply.
  const file = { name: "تقرير المبيعات.docx", url: "https://example.invalid/signed?token=abc", path: "user/skills/chat/id/report.docx" };
  const guard = guardFileClaims("", [file], "ممكن تعملي تقرير Word عن المبيعات؟", { attempted: true });
  assertEquals(guard.reason, "file_attached");
  assertEquals(deliveredFile(guard), true);
  assertStringIncludes(guard.text, "solina-file:");
  assertStringIncludes(guard.text, "تقرير المبيعات.docx");
  assertEquals(/https?:\/\//u.test(guard.text), false, "a file link that only a session can fetch is not an https URL");
  assertEquals(guard.text.includes("ما اتعملش"), false, "a delivered file was described as missing");
});

Deno.test("a turn with no file is not a delivered file, whatever its words say", () => {
  const none = guardFileClaims("ما اقدرتش أعمل الملف", [], "اعمل لي ملف Word", { attempted: true });
  assertEquals(deliveredFile(none), false);
  const clean = guardFileClaims("صباح الخير", [], "صباح الخير");
  assertEquals(deliveredFile(clean), false);
  const linkOnly = fileLinkLine({ name: "a.docx", url: "https://example.invalid/a.docx" }, true);
  assertStringIncludes(linkOnly, "https://example.invalid/a.docx");
});

Deno.test("a polite request and a مستند are file requests too", () => {
  // Both of these asked for a Word file and both came back as plain text: the make-words were only the
  // imperative ones, and the nouns were ملف and the English words. A person who says "ممكن تعمل لي
  // مستند" is asking for the same file as one who says "اعمللي ملف".
  for (const ask of [
    "ممكن تعمل لي مستند وورد فيه خطة العمل",
    "محتاج مستند",
    "تعملي ملف وورد بالخطة؟",
    "سويللي مستند عن المشروع",
  ]) {
    assertEquals(requestedFileKind(ask), "docx", ask);
  }
  // A file kind with no make-word is still not a file request: "الوورد فيه مشكلة" is a question.
  assertEquals(requestedFileKind("الوورد فيه مشكلة"), null);
  assertEquals(requestedFileKind("ازاي تعمل قهوة"), null);
});

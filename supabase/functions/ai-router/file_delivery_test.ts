import { assert, assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { claimsFileCreated, deliveredFile, fileLinkLine, guardFileClaims, guardPictureClaims } from "./file_delivery.ts";

// The reply the deployed app gave on Dec 9: a file claim and a link nothing serves.
const OBSERVED = "لقد قمت بإنشاء ملف Word فعلي بعنوان فوائد المشي الصباحي.\nيمكنك تحميله من هنا: [morning_walk_benefits.docx](sandbox:/morning_walk_benefits.docx)";

Deno.test("the observed fake reply loses its link and its claim, and the turn is one plain sentence", () => {
  const out = guardFileClaims(OBSERVED, [], "اعمللي ملف وورد عن فوائد المشي");
  assert(out.changed);
  assertEquals(out.reason, "claim_without_file");
  assert(!/sandbox:/i.test(out.text), out.text);
  assert(!out.text.includes("قمت بإنشاء ملف"), out.text);
  // The turn was nothing but the claim, so it is one sentence that says what happened - and it does
  // not talk about the reply: no «ملحوظة», no «اعتبر أي كلام فوق غير صحيح».
  assertEquals(out.text.includes("ملحوظة"), false, out.text);
  assertEquals(out.text.includes("اعتبر"), false, out.text);
  assertEquals(out.text.trim(), "مش قدرت أجهّز الملف ده فعليًا في الرد ده.");
});


Deno.test("english reply: claim and sandbox link are stripped, one plain English sentence", () => {
  const out = guardFileClaims("I've created a Word document for you. Download: [a.docx](sandbox:/a.docx)", [], "make me a word file");
  assert(!/sandbox:/i.test(out.text));
  assertStringIncludes(out.text, "couldn't actually make that file");
  assertEquals(/\bnote\b/iu.test(out.text), false, out.text);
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


Deno.test("a delivered file is recognised by the guard's verdict, not by an https link in the words", () => {
  // What the guard gets back for a file a skill built: the file is ours, handed over as
  // solina-file:<path>, and there is no https link anywhere in the reply.
  const file = { name: "تقرير المبيعات.docx", url: "https://example.invalid/signed?token=abc", path: "user/skills/chat/id/report.docx" };
  const guard = guardFileClaims("", [file], "ممكن تعملي تقرير Word عن المبيعات؟");
  assertEquals(guard.reason, "file_attached");
  assertEquals(deliveredFile(guard), true);
  assertStringIncludes(guard.text, "solina-file:");
  assertStringIncludes(guard.text, "تقرير المبيعات.docx");
  assertEquals(/https?:\/\//u.test(guard.text), false, "a file link that only a session can fetch is not an https URL");
  assertEquals(guard.text.includes("ما اتعملش"), false, "a delivered file was described as missing");
});


Deno.test("a turn with no file is not a delivered file, whatever its words say", () => {
  const none = guardFileClaims("ما اقدرتش أعمل الملف", [], "اعمل لي ملف Word");
  assertEquals(deliveredFile(none), false);
  const clean = guardFileClaims("صباح الخير", [], "صباح الخير");
  assertEquals(deliveredFile(clean), false);
  const linkOnly = fileLinkLine({ name: "a.docx", url: "https://example.invalid/a.docx" }, true);
  assertStringIncludes(linkOnly, "https://example.invalid/a.docx");
});


Deno.test("a saved SVG claimed with an empty link is a file claim, not a clean reply", () => {
  // The 15 Dec specimen: design.logo_svg completed, and the reply promised a saved file twice with
  // nothing after either colon, then contradicted itself in a note. The guard's verb list did not
  // know «تم تصميم» or «الرابط صالح», so both sentences survived it.
  const observed = "تم تصميم الشعار وحفظه كملف SVG. الرابط صالح لمدة ساعة:\n\nالملف جاهز، حمّله من هنا:";
  const out = guardFileClaims(observed, [], "اعملي صورة لوجو");
  assertEquals(out.reason, "claim_without_file");
  assertEquals(out.text.includes("حفظه كملف"), false);
  assertEquals(out.text.includes("الرابط صالح"), false);
  assertEquals(out.text.includes("حمّله من هنا"), false);
});

Deno.test("a handover with nothing after it is a claim, whatever verb led there", () => {
  // The structure is the claim: the colon is where the link should be, and there is nothing after it.
  for (const line of ["الرابط هنا:", "الملف جاهز:", "تحميل الملف:", "حمّله من هنا:"]) {
    const out = guardFileClaims(line, [], "اعمل ملف");
    assertEquals(out.reason, "claim_without_file", line);
    assertEquals(out.text.includes(line), false, line);
  }
});

Deno.test("a colon followed by content is an introduction, not a handover", () => {
  // The deploy lane's gate caught this on 15 Dec: a legitimate lead-in was deleted and the answer was
  // told it had made a fake file claim. "Nothing after the colon" is the condition.
  const leadIns = [
    "دي محتويات الملف:\n- البند الأول\n- البند التاني\n\nلو عايز أعدّل حاجة قولي.",
    "المحتوى اللي جوه الملف:\nسطر أول\nسطر تاني",
    "ملاحظة عن الملف:\nالنسخة دي أحدث من اللي بعتها امبارح.",
  ];
  for (const text of leadIns) {
    const out = guardFileClaims(text, [], "اقرا الملف");
    assertEquals(out.reason, "clean", text);
    assertEquals(out.text, text, text);
  }
});

Deno.test("a handover followed by a blank line is still a handover", () => {
  // The specimen: the first line ended in a colon, the next line was blank, and the second handover
  // ended the reply. Both are claims.
  const out = guardFileClaims("الرابط صالح لمدة ساعة:\n\nالملف جاهز، حمّله من هنا:", [], "اعمل ملف");
  assertEquals(out.reason, "claim_without_file");
  assertEquals(out.text.includes("الرابط صالح"), false);
  assertEquals(out.text.includes("حمّله من هنا"), false);
});

Deno.test("his own file, denied files and ordinary answers are untouched", () => {
  for (const text of [
    "مفيش ملف بالاسم ده عندك.",
    "الملف اللي بعتّه امبارح كان كبير.",
    "النهاردة الجو حر شوية.",
  ]) {
    const out = guardFileClaims(text, [], "سؤال");
    assertEquals(out.reason, "clean", text);
    assertEquals(out.text, text, text);
  }
});

Deno.test("a reply that would be left as the tail of a removed sentence is not served mid-thought", () => {
  const cut = guardFileClaims("لقد قمت بإنشاء ملف Word فعلي بعنوان الملخص.\nأو لو حاطّه في Drive أو Gmail، قولّي وأنا أحاول أوصله.", [], "خد الملف ده ولخصه");
  assert(cut.changed, "the guard did not act on a file claim");
  assert(!cut.text.trimStart().startsWith("أو"), `the reply still starts mid-sentence: ${cut.text}`);
  assertEquals(cut.reason, "claim_without_file", `wrong reason: ${cut.reason}`);
  assertEquals(cut.text.trim(), "مش قدرت أجهّز الملف ده فعليًا في الرد ده.", cut.text);
});

Deno.test("a reply whose remainder is a real answer keeps it, whole and without a note", () => {
  const kept = guardFileClaims("لقد قمت بإنشاء ملف Word فعلي بعنوان الملخص.\nالمبلغ الإجمالي 51,300 جنيه وآخر ميعاد للسداد 20 ديسمبر 2026.", [], "خد الملف ده ولخصه");
  assert(kept.text.includes("51,300"), "the answer was thrown away with the claim");
  assertEquals(kept.reason, "claim_without_file", `wrong reason: ${kept.reason}`);
  // The wrong sentence is gone; nothing is added after the answer.
  assertEquals(kept.text.includes("ملحوظة"), false, kept.text);
  assertEquals(kept.text.trim(), "المبلغ الإجمالي 51,300 جنيه وآخر ميعاد للسداد 20 ديسمبر 2026.", kept.text);
  assertEquals(kept.suffix, "", "a good answer was handed a note");
});

Deno.test("a picture claim with no picture: the sentence goes, no note is added", () => {
  // The picture half of the same rule: a guard removes the wrong sentence and leaves the answer. It
  // does not append a note about the reply - «ملحوظة:» is the guard talking, and on 17 Dec that habit
  // cost a whole invoice summary.
  const text = "اتفضل الصورة اللي طلبتها.\nالصورة كانت لقطة من التراس بتاع البيت، والجو كان صافي.";
  const out = guardPictureClaims(text, false, true);
  assertEquals(out.changed, true);
  assertEquals(out.text.includes("اتفضل الصورة"), false, `the claim survived: ${out.text}`);
  assertEquals(out.text.includes("ملحوظة"), false, `a note reached the person: ${out.text}`);
  assertEquals(out.text.trim(), "الصورة كانت لقطة من التراس بتاع البيت، والجو كان صافي.");
});

Deno.test("a turn that was only a picture claim gets one plain sentence", () => {
  const out = guardPictureClaims("اتفضل الصورة اللي طلبتها 🖼️\n\n![](https://example.com/fake.png)", false, true);
  assertEquals(out.text.includes("example.com/fake.png"), false, "the invented image link survived");
  assertEquals(out.text.trim(), "مش قدرت أطلع الصورة دي فعليًا. لو عايزها جرّب تطلبها تاني.");
});

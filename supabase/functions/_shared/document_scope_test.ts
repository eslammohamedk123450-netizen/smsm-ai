import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { objectiveWantsDocument } from "./document_scope.ts";

// The worker used to send any chat_work job to the document summariser when the conversation held a
// document, whatever the job was asked to do. Two live jobs on 15 Dec prove it: one asked for a
// comparison of AI models and one asked for a downloadable PDF, and both delivered a book summary.

Deno.test("a job that names the document gets the document", () => {
  for (const objective of [
    "لخّص كتاب «إدارة الأعمال.pdf» كاملًا بالعربية المصرية",
    "عايز الخلص الكتاب ده فpdf",
    "اعمل ملف PDF فيه ملخص الكتاب",
    "read the document and tell me what it says",
    "لخصي الملف ده",
  ]) {
    assert(objectiveWantsDocument(objective), `this names the document and was refused: ${objective}`);
  }
});

Deno.test("a job that does not name the document never gets it", () => {
  for (const objective of [
    "ابحث على الويب عن أحدث مقارنة موثوقة بين نماذج الذكاء الاصطناعي العامة الرائدة",
    "Create a downloadable PDF containing a clear, comprehensive Arabic Egyptian Arabic summary",
    "فكريني بعد عشر دقايق أتصل بصاحبي",
    "إيه أسعار الدولار النهاردة؟",
    "أنا بقولك إيه الأخبار",
  ]) {
    // The PDF one names a format but not the book: the format alone is not the document. It is
    // refused only when the document's own name is absent, which is the case here.
    const wanted = objectiveWantsDocument(objective, "كتاب إدارة الأعمال.pdf");
    assert(!wanted, `this does not name the document and was accepted: ${objective}`);
  }
});

Deno.test("the document's own name is enough, with or without its extension", () => {
  assert(objectiveWantsDocument("هات لي إدارة الأعمال تاني", "كتاب إدارة الأعمال.pdf"));
  assert(objectiveWantsDocument("افتح كتاب إدارة الأعمال.pdf", "كتاب إدارة الأعمال.pdf"));
});

Deno.test("an empty objective never opens the document", () => {
  assert(!objectiveWantsDocument("", "كتاب إدارة الأعمال.pdf"));
  assert(!objectiveWantsDocument(null, "كتاب إدارة الأعمال.pdf"));
});

// supabase/functions/_shared/document_failure.ts
//
// A file that arrived and could not be stored is a fact, not an absence.
//
// 15 Dec: he sent a PDF, extraction produced text, the direct path did not run, and the router's
// document block was built inside `if (stored) { … }` with no else. The store returned null, the
// block stayed empty, and the model - given his words and no file - answered that the file was not
// there. The file existed and the sentence said it did not: the same family as the logo turn and the
// Drive turn, where the code had the evidence and did not pass it on.
//
// So the else branch hands the model one fact. It is not a sentence a person reads: it is the line the
// model phrases in her own words, which is why it says what to do with it.

/**
 * The line the prompt carries when the file arrived and could not be stored.
 *
 * @param name the file's own name, as he sent it
 */
export function documentArrivedNotStored(name: string): string {
  const file = String(name ?? "").trim() || "الملف";
  return [
    `[حقيقة عن الرسالة دي: ${file} وصل فعلًا، بس ما اتعرفش يتخزن عندي، فمش قادر أقراه دلوقتي.`,
    "قول له كده بكلامك في سطر، واقترح إنه يبعته تاني. ومتقولش إن مفيش ملف ولا إنه ما وصلكش.]",
  ].join(" ");
}

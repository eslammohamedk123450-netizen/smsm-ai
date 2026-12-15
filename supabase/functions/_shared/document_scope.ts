// supabase/functions/_shared/document_scope.ts
//
// Which work is about the document in the conversation, and which work is not.
//
// Measured on 15 Dec: two chat_work jobs answered with a book summary. One asked for a comparison of
// AI models and one asked for a downloadable PDF, and the worker sent both to the document summariser
// because the conversation happened to hold a document. The job's own objective lost to whatever was
// in the conversation, which is the same defect as an answer to a question nobody asked.
//
// So the decision is the objective's, and it is a shape rather than a mood: the work names the file,
// the book, or a format of it, or it names the document's own name. Everything else is generic work,
// however much the conversation is about that book.

// Identity, not format. «اعمل ملف PDF» names a file and is about the document; «Create a
// downloadable PDF containing a summary» names a format and is not, and that is exactly the
// objective that delivered a book summary on 15 Dec. So a format word alone never opens the
// document, and a summarise word alone never does either: the work has to say what it is about.
const DOCUMENT_IDENTITY =
  /(ملف|ملفات|مستند|كتاب|كتب|ورق|صفحات|صفحة|document|documents|file|files|book|books)/iu;

export function objectiveWantsDocument(objective: string | null | undefined, documentName?: string | null): boolean {
  const text = String(objective ?? "").trim();
  if (!text) return false;
  if (DOCUMENT_IDENTITY.test(text)) return true;
  const name = String(documentName ?? "").trim();
  if (!name) return false;
  // The name as he says it: whole, without its extension, and without a leading «كتاب» or «ملف».
  const candidates = new Set<string>();
  candidates.add(name);
  const stem = name.replace(/\.[a-z0-9]{2,5}$/i, "").trim();
  candidates.add(stem);
  candidates.add(stem.replace(/^(كتاب|ملف|مستند|document|file)\s+/iu, "").trim());
  for (const candidate of candidates) {
    if (candidate.length >= 3 && text.includes(candidate)) return true;
  }
  return false;
}

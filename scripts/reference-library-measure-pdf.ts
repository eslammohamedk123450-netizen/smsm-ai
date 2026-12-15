import { extractPdfText } from "../supabase/functions/_shared/media_content.ts";
import { splitDocumentParts, searchDocumentParts } from "../supabase/functions/_shared/document_parts.ts";
import { readPdfText } from "../supabase/functions/_shared/pdf_text.ts";

const path = Deno.args[0] ?? "/tmp/doc.pdf";
const bytes = await Deno.readFile(path);
const text = await extractPdfText(new Uint8Array(bytes), 40000);
const parts = splitDocumentParts(text);
const questions = Deno.args.slice(1).length > 0
  ? Deno.args.slice(1)
  : ["إيه اللي بيقوله الجزء بتاع حماية الوكلاء والأدوات؟", "إيه خطة التنفيذ والمراحل؟"];
const results = questions.map((question) => {
  const [match] = searchDocumentParts(parts, question, { limit: 1 });
  return { question, part: match?.part.label ?? null, chars: match?.part.text.length ?? 0, score: match?.score ?? 0, text: match?.part.text ?? "" };
});
const legacy = await readPdfText(bytes);
console.log(JSON.stringify({
  pdf_chars: text.length,
  pdf_text: text,
  parts: parts.length,
  first_labels: parts.slice(0, 4).map((p) => p.label),
  legacy_kind: legacy.kind,
  legacy_sample: legacy.kind === "text" ? legacy.text.slice(0, 120) : null,
  results,
}, null, 2));

import { documentEnvelope, documentOpeningLine } from "./document_store.ts";

Deno.test("a file the turn could not carry whole says so", () => {
  const carried = "س".repeat(12000);
  const envelope = documentEnvelope("تقرير.md", carried, 67000);
  if (!envelope.includes('shown="12000"')) throw new Error("the envelope must say how much it carries");
  if (!envelope.includes('of="67000"')) throw new Error("the envelope must say how much the file has");
  if (!envelope.includes("متقولش إنك قريت الملف كله")) throw new Error("the model must be told not to claim the whole file");

  const opening = documentOpeningLine({ name: "تقرير.md", chars: 12000, totalChars: 67000, text: carried });
  if (!opening.includes("67000")) throw new Error("the opening line must carry the real size");
  if (!opening.includes("12000")) throw new Error("the opening line must say how much arrived");
});

Deno.test("a file that fits carries no truncation language", () => {
  const text = "س".repeat(500);
  const envelope = documentEnvelope("مذكرة.md", text, 500);
  if (envelope.includes(" of=")) throw new Error("a whole file must not be labelled cut");
  if (envelope.includes("متقولش")) throw new Error("a whole file needs no warning");
  const opening = documentOpeningLine({ name: "مذكرة.md", chars: 500, totalChars: 500, text });
  if (opening.includes("وصل منها")) throw new Error("a whole file needs no warning");
});

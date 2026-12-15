// A question about a file reaches the part of the file that answers it.
//
// The owner's example, 15 Dec: he sends a PDF, asks about question five, and she goes into the file and
// answers from that question. Today the file is inlined into the turn and cut at 6,000 characters, so
// the end of a document is never in front of her. These tests pin the mechanism and the two things that
// make it safe: the part comes back verbatim, and it comes back alone.
import { assert, assertEquals } from "jsr:@std/assert";
import {
  DOCUMENT_PART_NOT_FOUND,
  DOCUMENT_PART_TOOL,
  documentPartAnswer,
  normalizeNumbers,
  numbersIn,
  searchDocumentParts,
  splitDocumentParts,
} from "./document_parts.ts";

/** A five-question document, one question per page, the way a lecture handout arrives. */
const PAGES = [
  "ورقة أسئلة المحاضرة الأولى\n\nسؤال ١: إيه الفرق بين الذاكرة والسجل؟",
  "سؤال ٢: إمتى بنستخدم التخزين المؤقت؟",
  "سؤال ٣: ليه بنقيس التوكنز قبل الرد؟",
  "سؤال ٤: إزاي بنوزع الطلبات على المفاتيح؟",
  "سؤال ٥: إيه اللي بيحصل لما الكوتة تخلص؟\n\nالجواب: الطلب بيستنى لبكرة، والكوتة بترجع مع أول اليوم اللي بعده.",
];

const DOCUMENT = PAGES.join("\f");

Deno.test("a document splits on its own page breaks, and the labels are the pages", () => {
  const parts = splitDocumentParts(DOCUMENT);
  assertEquals(parts.length, 5);
  assertEquals(parts[0].label.startsWith("صفحة 1"), true, `the first part is labelled ${parts[0].label}`);
  assertEquals(parts[4].label.startsWith("صفحة 5"), true, `the fifth part is labelled ${parts[4].label}`);
  // The part is the page's own text, verbatim: no summary, no rewrite.
  assert(parts[4].text.includes("الجواب: الطلب بيستنى لبكرة"));
});

Deno.test("«سؤال خمسة» reaches question five, and only question five", () => {
  const parts = splitDocumentParts(DOCUMENT);
  const answer = documentPartAnswer(parts, "إيه جواب سؤال خمسة؟");
  assertEquals(answer.found, true);
  assertEquals(answer.part?.id, "p5", "the question reached the wrong part");
  assert(answer.text.includes("الكوتة بترجع"), "the answering part did not come back");
  assert(!answer.text.includes("التخزين المؤقت"), "another part came along");
  assert(!answer.text.includes("الذاكرة والسجل"), "another part came along");
});

Deno.test("«سؤال ٥» with the Arabic-Indic digit reaches the same part", () => {
  const parts = splitDocumentParts(DOCUMENT);
  assertEquals(documentPartAnswer(parts, "سؤال ٥").part?.id, "p5");
  assertEquals(normalizeNumbers("سؤال ٥"), "سؤال 5");
});

Deno.test("a question the file does not answer says so, and does not return a part anyway", () => {
  const parts = splitDocumentParts(DOCUMENT);
  const answer = documentPartAnswer(parts, "إيه أسعار الاشتراك في الدنمارك؟");
  assertEquals(answer.found, false);
  assertEquals(answer.part, null);
  assertEquals(answer.text, DOCUMENT_PART_NOT_FOUND);
});

Deno.test("a file with no page breaks splits into parts that fit, and a part is cut on a sentence end", () => {
  const long = Array.from({ length: 40 }, (_, index) => `الجملة رقم ${index + 1} في الملف.`).join(" ");
  const parts = splitDocumentParts(long, { maxChars: 300 });
  assert(parts.length > 1, "a long block was not split");
  for (const part of parts) {
    assert(part.text.length <= 320, `a part is ${part.text.length} characters, over the budget`);
    assert(!part.text.startsWith(" "), "a part starts with a space, so the cut was mid-word");
    // Every part ends where a sentence ended: the cut never lands inside a word.
    assert(/[.؟!]$/.test(part.text.trim()), `a part ends mid-sentence: ${part.text.slice(-30)}`);
  }
});

Deno.test("the pdfjs extractor's page markers are page labels too", () => {
  // The extractor that reads a real PDF writes «[صفحة ١]» into the text instead of a form feed. Both
  // are the same thing to a person looking at the file, so both have to be a page.
  const extracted = "[صفحة 1]\nمقدمة قصيرة.\n[صفحة 2]\nسؤال 2: إمتى بنستخدم التخزين المؤقت؟\n[صفحة 3]\nخاتمة قصيرة.";
  const parts = splitDocumentParts(extracted);
  assertEquals(parts.length, 3);
  assertEquals(parts[1].label.startsWith("صفحة 2"), true, `the second part is labelled ${parts[1].label}`);
  const answer = documentPartAnswer(parts, "سؤال 2");
  assertEquals(answer.part?.id, "p2");
});

Deno.test("a question with only stopwords reaches nothing", () => {
  const parts = splitDocumentParts(DOCUMENT);
  assertEquals(searchDocumentParts(parts, "إيه ده؟"), []);
  assertEquals(numbersIn("سؤال خمسة"), ["5"]);
});

Deno.test("the tool contract takes a document handle and the question, never the file's text", () => {
  assertEquals(DOCUMENT_PART_TOOL.name, "reference.part");
  const schema = DOCUMENT_PART_TOOL.inputSchema as unknown as { required: string[]; properties: Record<string, unknown> };
  assertEquals(schema.required, ["document", "question"]);
  assert(!("text" in schema.properties), "the tool accepts the whole file as an argument");
});

Deno.test("a document with headings labels its parts by the heading as well as the place", () => {
  const paragraph = "ده نص طويل شوية عشان الجزء يبقى أكبر من الحد. ".repeat(6).trim();
  const withHeadings = `# الفصل الأول\n\n${paragraph}\n\n# الفصل الثاني\n\n${paragraph}`;
  const parts = splitDocumentParts(withHeadings, { maxChars: 220 });
  assert(parts.length >= 2, "the headings were not split into parts");
  assert(parts.some((part) => part.label.includes("الفصل")), "no part carries its heading");
});

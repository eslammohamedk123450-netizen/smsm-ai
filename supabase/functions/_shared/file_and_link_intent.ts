// What the person actually asked for, said back to the planner in one line.
//
// Two requests kept failing in the same way: a person asked for a Word file and got the article
// written into the chat, and a person asked what a link says and got "I cannot open external links"
// while the link skill sat in the offered tool list. In both cases the planner had the tool and did
// not reach for it. This module turns the request into an explicit instruction it cannot miss.
//
// It only ever adds a directive. It never removes a tool, never invents a file, and never answers on
// the planner's behalf.

export type FileKind = "word" | "excel" | "presentation" | "pdf";

const FILE_TOOLS: Record<FileKind, string> = {
  word: "document.word",
  excel: "document.excel",
  presentation: "document.presentation",
  pdf: "document.pdf",
};

const FILE_LABELS: Record<FileKind, string> = {
  word: "Word",
  excel: "Excel",
  presentation: "PowerPoint",
  pdf: "PDF",
};

/** A word that names the file format, in the way people actually type it. */
const KIND_WORDS: Array<{ kind: FileKind; pattern: RegExp }> = [
  { kind: "word", pattern: /(وورد|وررد|word|docx|\.doc\b|مستند نص|مستند وورد)/i },
  { kind: "excel", pattern: /(اكسل|إكسل|excel|xlsx|\.xls\b|شيت|جدول بيانات)/i },
  { kind: "presentation", pattern: /(بوربوينت|بوربوينت|powerpoint|pptx|\.ppt\b|عرض تقديمي|سلايدات|شرائح)/i },
  { kind: "pdf", pattern: /(pdf|بيدي إف|ملف بي دي اف)/i },
];

/** A verb that means "make me one". Without one, the person is talking about a file, not asking. */
const CREATE_VERB = /(اعمل|أعمل|اكتب|أكتب|جهز|أجهز|حضر|أحضر|طلع|أطلع|سوي|انشئ|أنشئ|انشا|إنشاء|عمل|عايز|عاوز|محتاج|create|make|write|generate|build|prepare|produce)/i;

const URL_PATTERN = /https?:\/\/[^\s<>"')\]]+/i;

export function detectFileKind(text: string): FileKind | null {
  if (!text || !CREATE_VERB.test(text)) return null;
  for (const entry of KIND_WORDS) {
    if (entry.pattern.test(text)) return entry.kind;
  }
  return null;
}

export function extractFirstUrl(text: string): string | null {
  const match = text.match(URL_PATTERN);
  return match ? match[0].replace(/[.,،؛;]+$/, "") : null;
}

/**
 * The line the planner is given. Empty when the message asks for neither a file nor a link, so an
 * ordinary chat turn carries no extra instruction.
 */
export function buildDeliveryDirective(text: string): string {
  const lines: string[] = [];
  const kind = detectFileKind(text);
  if (kind) {
    const tool = FILE_TOOLS[kind];
    lines.push(
      `The person asked for a ${FILE_LABELS[kind]} file. Produce the real file by calling ${tool}. ` +
        "Do not paste the document text into the reply as a substitute, and never say you cannot create files: " +
        "the tool builds the file and returns a download link. Keep the chat reply short and point at the file.",
    );
  }
  const url = extractFirstUrl(text);
  if (url) {
    lines.push(
      `The message contains this link: ${url}. When the person asks what it says, summarise it, or asks about its content, ` +
        "call reading.link_summary with that URL and answer from what it returns. " +
        "If the question needs a specific figure, date or quote from the page, call reading.full_page instead: " +
        "it returns the page's own text with no summary in between, so the number cannot be lost. " +
        "Never reply that you cannot open or read external links: the skill can.",
    );
  }
  if (lines.length === 0) return "";
  return ["### What this request needs", ...lines].join("\n");
}

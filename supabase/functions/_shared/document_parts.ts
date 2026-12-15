// A file is not a prompt: a question about a document reaches the part of it that answers, not all of it.
//
// The owner's example, 15 Dec 2026: he sends a PDF, it is understood and stored, then he asks about
// question five - and she goes into the file, finds that question and answers from it. Today the file
// is inlined into the turn: the Telegram intake cuts it at 6,000 characters and appends the first
// 6,000 to his message, so a 40-page document arrives as its first pages and a question about the end
// of it is answered from the beginning, or not at all.
//
// This module is the half of that design that can be proved without a store: the split, the lookup,
// and the part that comes back with its own label and its own source. It knows nothing about buckets
// or tables, so the same functions serve a stored document, a document attached to this turn, and a
// test.
//
// What it deliberately does not do: summarize, rewrite, or "understand" the file. A part comes back
// verbatim with the label it had, because the answer has to be quoted from the file, not produced
// about it.

/** A part of a document: the smallest thing that can answer a question on its own. */
export interface DocumentPart {
  /** Stable inside one document: p1, p2, ... in reading order. */
  id: string;
  /** Where the part sits in the file, in the words a person would use: «صفحة ٥». */
  label: string;
  /** The part's own text, verbatim. */
  text: string;
}

export interface SplitOptions {
  /** The most text one part may carry. A part is what a turn pays for, so this is the budget. */
  maxChars?: number;
}

/** Arabic-Indic digits are how an Arabic page number is usually written, and they are not 0-9. */
const ARABIC_INDIC = "٠١٢٣٤٥٦٧٨٩";

/** A number written as a word, because «سؤال خمسة» is how a person asks for question five. */
const NUMBER_WORDS: ReadonlyArray<[RegExp, string]> = [
  [/الاول|الأول|اول|أول/u, "1"],
  [/الثاني|التاني|ثاني|تاني/u, "2"],
  [/الثالث|التالت|ثالث|تالت/u, "3"],
  [/الرابع|رابع/u, "4"],
  [/الخامس|خامس/u, "5"],
  [/السادس|سادس/u, "6"],
  [/السابع|سابع/u, "7"],
  [/الثامن|تامن/u, "8"],
  [/التاسع|تاسع/u, "9"],
  [/العاشر|عاشر/u, "10"],
  [/واحد|واحده/u, "1"],
  [/اتنين|اثنين/u, "2"],
  [/تلاته|ثلاثه|ثلاثة/u, "3"],
  [/اربعه|أربعه|أربعة/u, "4"],
  [/خمسه|خمسة/u, "5"],
  [/سته|ستة/u, "6"],
  [/سبعه|سبعة/u, "7"],
  [/تمانيه|ثمانيه|ثمانية/u, "8"],
  [/تسعه|تسعة/u, "9"],
  [/عشره|عشرة/u, "10"],
];

/** Every digit in the text as 0-9, and every number word as its digit. Matching only; nothing is stored. */
export function normalizeNumbers(text: string): string {
  let out = String(text ?? "");
  out = out.replace(/[٠-٩]/gu, (digit) => String(ARABIC_INDIC.indexOf(digit)));
  out = out.replace(/[۰-۹]/gu, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)));
  for (const [pattern, value] of NUMBER_WORDS) out = out.replace(new RegExp(pattern.source, "gu"), ` ${value} `);
  return out;
}

/** A line short enough to be a heading, and shaped like one. */
function headingOf(block: string): string | null {
  const first = block.split("\n").map((line) => line.trim()).find((line) => line.length > 0) ?? "";
  if (!first) return null;
  if (first.length > 70) return null;
  const looksLikeHeading = /^#{1,6}\s+/u.test(first)
    || /^[\d٠-٩]+\s*[.)\-–]\s*/u.test(first)
    || /^(?:سؤال|السؤال|س|فصل|الفصل|بند|البند|القسم|جزء|section|question)\b/iu.test(first);
  if (!looksLikeHeading) return null;
  return first.replace(/^#{1,6}\s+/u, "").replace(/[*_`]/gu, "").trim();
}

/**
 * Split a document's text into parts.
 *
 * Page breaks win when the file has them (a PDF does: the extractor separates pages with a form
 * feed), because «صفحة ٥» is the label the person is looking at. Inside a page, and for a file with no
 * page breaks, the split is on blank lines up to `maxChars`, and a block too long to fit is cut on a
 * sentence end rather than mid-word.
 */
export function splitDocumentParts(text: string, options: SplitOptions = {}): DocumentPart[] {
  const maxChars = Math.max(200, options.maxChars ?? 1200);
  const source = String(text ?? "");
  if (!source.trim()) return [];
  // Two kinds of page break reach this function: the form feed a PDF extractor leaves, and the
  // «[صفحة ٣]» marker the pdfjs extractor writes into the text. Both mean the same thing to a person
  // looking at the file, so both become a page label rather than an anonymous part number.
  const markerPages = [...source.matchAll(/\[صفحة\s*(\d+)\]/gu)].map((match) => Number(match[1]));
  const byMarker = markerPages.length > 1;
  const pages = byMarker
    ? source.split(/\[صفحة\s*\d+\]/gu).slice(1)
    : source.split("\f");
  const hasPages = pages.length > 1;
  const pageNumberOf = (index: number) => (byMarker ? markerPages[index] : index + 1);
  const parts: DocumentPart[] = [];
  let partNumber = 0;
  const push = (body: string, pageNumber: number | null) => {
    const clean = body.trim();
    if (!clean) return;
    partNumber += 1;
    const heading = headingOf(clean);
    const where = hasPages && pageNumber !== null ? `صفحة ${pageNumber}` : `جزء ${partNumber}`;
    parts.push({
      id: `p${partNumber}`,
      label: heading ? `${where} — ${heading}` : where,
      text: clean,
    });
  };
  const blocks = (page: string): string[] => page.split(/\n\s*\n/u).map((block) => block.trim()).filter(Boolean);
  pages.forEach((page, pageIndex) => {
    const pageNumber = pageNumberOf(pageIndex);
    let buffer = "";
    const flush = () => {
      if (buffer.trim()) push(buffer, hasPages ? pageNumber : null);
      buffer = "";
    };
    for (const block of blocks(page)) {
      if (block.length > maxChars) {
        flush();
        // A block that is bigger than one part: cut on sentence ends, and keep the last sentence whole.
        let rest = block;
        while (rest.length > maxChars) {
          const window = rest.slice(0, maxChars);
          const cut = Math.max(window.lastIndexOf(". "), window.lastIndexOf("؟ "), window.lastIndexOf("\n"));
          const at = cut > maxChars * 0.5 ? cut + 1 : maxChars;
          push(rest.slice(0, at), hasPages ? pageNumber : null);
          rest = rest.slice(at);
        }
        if (rest.trim()) push(rest, hasPages ? pageNumber : null);
        continue;
      }
      if ((buffer + "\n\n" + block).length > maxChars) flush();
      buffer = buffer ? `${buffer}\n\n${block}` : block;
    }
    flush();
  });
  return parts;
}

export interface DocumentPartMatch {
  part: DocumentPart;
  score: number;
  hits: string[];
}

export interface DocumentSearchOptions {
  /** At most this many parts come back. One is the default: a question has one answer. */
  limit?: number;
  /** Below this score a part is not an answer. Two content words is the floor. */
  minScore?: number;
}

const STOPWORDS = new Set([
  "من", "في", "علي", "عن", "مع", "الي", "انه", "ان", "او", "ثم", "قد", "كل", "بعض", "بعد", "قبل",
  "عند", "هو", "هي", "هم", "انا", "انت", "احنا", "ده", "دي", "هذا", "هذه", "اللي", "ايه", "اي",
  "كيف", "ازاي", "امتي", "فين", "مين", "كام", "ليه", "هل", "يا", "بس", "كمان", "قولي", "قوللي",
  "عايز", "ممكن", "لو", "سمحت", "بليز", "please", "the", "a", "an", "of", "is", "are", "what",
  "who", "where", "when", "how", "about", "tell", "me", "you", "and", "to", "in", "on", "for",
]);

function words(text: string): string[] {
  return String(text ?? "").replace(/[^\p{L}\p{N}\s]+/gu, " ").split(/\s+/).filter(Boolean);
}

/** The content words of a question, numbers included: «سؤال خمسة» is a number and a subject. */
export function contentWords(question: string): string[] {
  return words(normalizeNumbers(question).toLowerCase())
    .filter((word) => !STOPWORDS.has(word) && word.length > 1);
}

/**
 * The numbers a question names, as digits: the page, the section, the question.
 *
 * A decimal stays one number. «5.3» is a section, not page five, and reading it as five is how a
 * question about question five came back with section 5.3 of an unrelated document.
 */
export function numbersIn(text: string): string[] {
  return (normalizeNumbers(text).match(/\d+(?:[.,]\d+)?/gu) ?? []);
}

/**
 * The parts of a document that answer a question, best first.
 *
 * Two signals, and both are counted rather than guessed: a content word the part shares with the
 * question, and a number the question names that the part's own label or first line carries. A
 * question about question five therefore reaches the part labelled five even when its words are
 * ordinary, which is exactly the case the owner described.
 */
export function searchDocumentParts(
  parts: readonly DocumentPart[],
  question: string,
  options: DocumentSearchOptions = {},
): DocumentPartMatch[] {
  const limit = Math.max(1, options.limit ?? 1);
  const minScore = options.minScore ?? 2;
  const questionWords = contentWords(question);
  const questionNumbers = new Set(numbersIn(question));
  if (questionWords.length === 0 && questionNumbers.size === 0) return [];
  const matches: DocumentPartMatch[] = [];
  for (const part of parts) {
    const haystack = new Set(words(`${normalizeNumbers(part.label)} ${normalizeNumbers(part.text)}`.toLowerCase()));
    const hits: string[] = [];
    let score = 0;
    for (const word of questionWords) {
      if (haystack.has(word)) {
        score += 1;
        hits.push(word);
      }
    }
    // The label is where a page or question number lives, and a named number is worth more than a
    // shared word: it is the handle the person used to point at the part.
    const labelNumbers = new Set(numbersIn(part.label));
    for (const number of questionNumbers) {
      if (labelNumbers.has(number)) {
        score += 3;
        hits.push(`#${number}`);
      }
    }
    if (score >= minScore) matches.push({ part, score, hits });
  }
  matches.sort((left, right) => right.score - left.score || left.part.id.localeCompare(right.part.id));
  return matches.slice(0, limit);
}

/** What the tool says when the question does not reach any part of the file. */
export const DOCUMENT_PART_NOT_FOUND = "مفيش جزء في الملف بيجاوب على السؤال ده.";

export interface DocumentPartAnswer {
  /** The part, verbatim, with the label it had in the file, or the sentence that says it was not found. */
  text: string;
  part: DocumentPart | null;
  found: boolean;
}

/** The tool's own answer: the one part that answers, with its label, and nothing else from the file. */
export function documentPartAnswer(
  parts: readonly DocumentPart[],
  question: string,
  options: DocumentSearchOptions = {},
): DocumentPartAnswer {
  const [match] = searchDocumentParts(parts, question, options);
  if (!match) return { text: DOCUMENT_PART_NOT_FOUND, part: null, found: false };
  return { text: `[${match.part.label}]\n${match.part.text}`, part: match.part, found: true };
}

/**
 * The tool contract.
 *
 * `document` is the handle the caller already has - a stored file's id, or the attachment on this
 * turn - so the model never pastes a file's text into a call, which would be the whole file in the
 * prompt with extra steps.
 */
export const DOCUMENT_PART_TOOL = {
  name: "reference.part",
  description:
    "جزء من ملف عند المستخدم: بترجع الجزء اللي بيجاوب على السؤال بس، بمكانه في الملف (صفحة أو سؤال). نادِها لما يسأل عن حاجة في ملف بعته، بدل ما تقرا الملف كله.",
  inputSchema: {
    type: "object",
    properties: {
      document: {
        type: "string",
        minLength: 1,
        maxLength: 200,
        description: "معرّف الملف اللي عنده، زي ما وصل في المحادثة.",
      },
      question: {
        type: "string",
        minLength: 2,
        maxLength: 300,
        description: "السؤال زي ما اتقال، زي «سؤال خمسة» أو «إيه اللي في صفحة ١٢».",
      },
    },
    required: ["document", "question"],
    additionalProperties: false,
  },
} as const;

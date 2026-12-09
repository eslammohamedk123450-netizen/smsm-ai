/**
 * Splitting an answer into Telegram-sized messages.
 *
 * Telegram rejects anything over 4096 characters, and a cut in the middle of a
 * sentence reads like a different, sloppier agent. So a long answer is split at
 * paragraph boundaries first, then lines, then sentences, then words, and only
 * a single unbreakable token is ever cut mid-word. Fenced code blocks stay
 * balanced: a block that spans two messages is closed and reopened with the same
 * language tag.
 */

export const TELEGRAM_MESSAGE_LIMIT = 4096;

const FENCE = "```";
/** Room reserved for the closing fence plus its newline on a reopened block. */
const FENCE_RESERVE = FENCE.length + 2;
const PARAGRAPH_SEPARATOR = "\n\n";

interface Segment {
  text: string;
  code: boolean;
  lang: string;
}

/** A high surrogate at the end of a cut would split an emoji; step back one unit. */
function safeCutIndex(text: string, index: number): number {
  if (index <= 0) return 0;
  if (index >= text.length) return text.length;
  const code = text.charCodeAt(index - 1);
  return code >= 0xd800 && code <= 0xdbff ? index - 1 : index;
}

function hardCut(text: string, limit: number): string[] {
  const pieces: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    const cut = safeCutIndex(rest, limit);
    pieces.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest.length > 0) pieces.push(rest);
  return pieces;
}

function splitByWords(text: string, limit: number): string[] {
  const words = text.split(/(\s+)/).filter((part) => part.length > 0);
  const pieces: string[] = [];
  let current = "";
  for (const word of words) {
    if (word.length > limit) {
      if (current.trim()) pieces.push(current.trimEnd());
      current = "";
      pieces.push(...hardCut(word, limit));
      continue;
    }
    if (current.length + word.length > limit) {
      if (current.trim()) pieces.push(current.trimEnd());
      current = word.trimStart();
      continue;
    }
    current += word;
  }
  if (current.trim()) pieces.push(current.trimEnd());
  return pieces;
}

function splitSentence(sentence: string, limit: number): string[] {
  if (sentence.length <= limit) return [sentence];
  return splitByWords(sentence, limit);
}

/** Paragraph → line → sentence → word, never exceeding `limit`. */
export function splitPlainText(text: string, limit: number): string[] {
  if (text.length <= limit) return text.length > 0 ? [text] : [];
  const pieces: string[] = [];
  let current = "";

  const flush = () => {
    if (current.trim().length > 0) pieces.push(current.trimEnd());
    current = "";
  };

  for (const paragraph of text.split(/\n{2,}/)) {
    if (paragraph.length === 0) continue;
    if (
      paragraph.length + PARAGRAPH_SEPARATOR.length + current.length <= limit
    ) {
      current = current.length > 0
        ? `${current}${PARAGRAPH_SEPARATOR}${paragraph}`
        : paragraph;
      continue;
    }
    flush();
    if (paragraph.length <= limit) {
      current = paragraph;
      continue;
    }
    for (const line of paragraph.split("\n")) {
      if (line.length + current.length + 1 <= limit) {
        current = current.length > 0 ? `${current}\n${line}` : line;
        continue;
      }
      flush();
      if (line.length <= limit) {
        current = line;
        continue;
      }
      // Sentences keep their terminator; Arabic uses ؟ and ۔ as well.
      const sentences = line.match(/[^.!?؟۔]+[.!?؟۔]*\s*/g) ?? [line];
      for (const sentence of sentences) {
        if (sentence.length + current.length <= limit) {
          current += sentence;
          continue;
        }
        flush();
        if (sentence.length <= limit) {
          current = sentence;
          continue;
        }
        const words = splitSentence(sentence, limit);
        for (const word of words.slice(0, -1)) pieces.push(word);
        current = words.at(-1) ?? "";
      }
    }
  }
  flush();
  return pieces;
}

/** Fenced blocks are kept whole where they fit; oversized ones are re-wrapped. */
function toSegments(text: string): Segment[] {
  const segments: Segment[] = [];
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let buffer: string[] = [];
  let inCode = false;
  let lang = "";

  const flush = () => {
    if (buffer.length > 0) {
      segments.push({ text: buffer.join("\n"), code: inCode, lang });
      buffer = [];
    }
  };

  for (const line of lines) {
    const fence = /^\s*```(.*)$/.exec(line);
    if (!fence) {
      buffer.push(line);
      continue;
    }
    if (!inCode) {
      flush();
      inCode = true;
      lang = fence[1].trim().split(/\s+/)[0] ?? "";
      buffer.push(line);
      continue;
    }
    buffer.push(line);
    flush();
    inCode = false;
    lang = "";
  }
  flush();
  return segments;
}

function wrapCode(inner: string, lang: string): string {
  const opening = lang ? `${FENCE}${lang}` : FENCE;
  return `${opening}\n${inner}\n${FENCE}`;
}

export function splitMessage(
  text: string,
  limit: number = TELEGRAM_MESSAGE_LIMIT,
): string[] {
  const normalized = text.replace(/\r\n?/g, "\n").trim();
  if (normalized.length === 0) return [];
  if (normalized.length <= limit) return [normalized];

  const pieces: string[] = [];
  for (const segment of toSegments(normalized)) {
    if (!segment.code) {
      pieces.push(...splitPlainText(segment.text, limit));
      continue;
    }
    const opening = segment.lang ? `${FENCE}${segment.lang}` : FENCE;
    const inner = segment.text
      .replace(/^\s*```[^\n]*\n?/, "")
      .replace(/\n?\s*```\s*$/, "");
    const innerBudget = limit - opening.length - FENCE.length - FENCE_RESERVE;
    if (innerBudget <= 0) {
      pieces.push(...splitPlainText(segment.text, limit));
      continue;
    }
    for (const part of splitPlainText(inner, innerBudget)) {
      pieces.push(wrapCode(part, segment.lang));
    }
  }

  // Re-join neighbouring pieces while they still fit: splitting must not turn a
  // short answer into a burst of tiny messages.
  const chunks: string[] = [];
  let current = "";
  for (const piece of pieces) {
    if (piece.length > limit) {
      if (current) chunks.push(current);
      current = "";
      chunks.push(...hardCut(piece, limit));
      continue;
    }
    if (current.length === 0) {
      current = piece;
      continue;
    }
    const candidate = `${current}${PARAGRAPH_SEPARATOR}${piece}`;
    if (candidate.length <= limit) {
      current = candidate;
      continue;
    }
    chunks.push(current);
    current = piece;
  }
  if (current) chunks.push(current);
  return chunks.filter((chunk) => chunk.trim().length > 0);
}

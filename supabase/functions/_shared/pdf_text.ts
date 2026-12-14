/**
 * Reading a PDF someone handed her, with nothing to install.
 *
 * On 14 Dec he sent a PDF to the bot and got «مش عارف أقرا الملف ده كنص» in the same second he sent it:
 * the attachment path refused every non-text type before downloading anything, so no file was ever
 * opened. That is the defect this module exists for.
 *
 * A pdfjs-style renderer is the wrong tool here: the edge bundle cannot load its worker file, and a
 * dependency that fails at runtime is worse than no dependency. This reads the text layer directly -
 * the content streams are inflated with the platform's own DecompressionStream, and the text operators
 * inside them are turned into lines. It says three different things on purpose, because they are three
 * different answers to give him:
 * - text came out: she can answer about the document;
 * - no text layer (a scan or an image-only export): she must say that, not "I cannot read this file";
 * - the file could not be opened at all: a third sentence again.
 */

export type PdfReadOutcome =
  | { kind: "text"; text: string; pages: number }
  | { kind: "no_text_layer"; pages: number }
  | { kind: "unreadable"; reason: string };

export const PDF_TEXT_LIMIT = 20000;

const LATIN1 = new TextDecoder("latin1");

/** How many objects to inflate before giving up: a 500-page scan should not hold the turn open. */
const MAX_STREAMS = 400;

function isPdf(bytes: Uint8Array): boolean {
  return LATIN1.decode(bytes.subarray(0, 5)) === "%PDF-";
}

/** Inflate one zlib/deflate stream; null when the bytes are not a compressed stream we can open. */
async function inflate(raw: Uint8Array): Promise<Uint8Array | null> {
  const attempts: Array<"deflate" | "deflate-raw"> = ["deflate", "deflate-raw"];
  for (const format of attempts) {
    try {
      // A copy over a plain ArrayBuffer: a Uint8Array<ArrayBufferLike> is not a BlobPart under this
      // lib, because its buffer might be shared. The copy is one stream of one PDF.
      const copy = new Uint8Array(raw.byteLength);
      copy.set(raw);
      const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream(format));
      const buffer = await new Response(stream).arrayBuffer();
      return new Uint8Array(buffer);
    } catch {
      // Try the next format; a stream that is neither is not text we can read.
    }
  }
  return null;
}

/** The literal strings inside a content stream, in the order the page draws them. */
function textFromContentStream(content: string): string[] {
  const lines: string[] = [];
  // Three ways a PDF draws text: a literal string, a hex string, and arrays of either before TJ.
  // pdf-lib (and most generators) write hex, so handling only literals read nothing at all.
  const literal = /\((?:\\.|[^\\()])*\)|<[0-9A-Fa-f\s]+>/g;
  let match: RegExpExecArray | null;
  let current: string[] = [];
  let lastIndex = 0;
  while ((match = literal.exec(content)) !== null) {
    const between = content.slice(lastIndex, match.index);
    // A new text-positioning operator between strings starts a new line.
    if (/T[dDm*]|Tj|'|"/.test(between) && current.length > 0 && /T[dDm*]/.test(between)) {
      lines.push(current.join(""));
      current = [];
    }
    const token = match[0];
    const raw = token.startsWith("<")
      ? decodeHexString(token.slice(1, -1))
      : unescapePdfString(token.slice(1, -1));
    current.push(raw);
    lastIndex = match.index + match[0].length;
  }
  if (current.length > 0) lines.push(current.join(""));
  return lines;
}


/** A hex string is UTF-16BE when it opens with a BOM, and single-byte otherwise. */
function decodeHexString(hex: string): string {
  const clean = hex.replace(/\s+/g, "");
  if (clean.length === 0) return "";
  const bytes: number[] = [];
  for (let index = 0; index + 1 < clean.length; index += 2) {
    bytes.push(Number.parseInt(clean.slice(index, index + 2), 16));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = "";
    for (let index = 2; index + 1 < bytes.length; index += 2) {
      out += String.fromCharCode((bytes[index] << 8) | bytes[index + 1]);
    }
    return out;
  }
  return String.fromCharCode(...bytes);
}

function unescapePdfString(value: string): string {
  return value
    .replace(/\\([nrtbf()\\])/g, (_all, char: string) => {
      switch (char) {
        case "n": return "\n";
        case "r": return "\r";
        case "t": return "\t";
        case "b": return "\b";
        case "f": return "\f";
        default: return char;
      }
    })
    .replace(/\\([0-7]{1,3})/g, (_all, oct: string) => String.fromCharCode(Number.parseInt(oct, 8)));
}

/**
 * Read the text layer of a PDF.
 *
 * `pages` is the page count when it can be read from the file, and 0 when it cannot - the caller only
 * uses it to say how much was read.
 */
export async function readPdfText(bytes: Uint8Array): Promise<PdfReadOutcome> {
  if (!isPdf(bytes)) return { kind: "unreadable", reason: "not a pdf" };
  const source = LATIN1.decode(bytes);
  const pageMatches = source.match(/\/Type\s*\/Page[^s]/g);
  const pages = pageMatches ? pageMatches.length : 0;

  const collected: string[] = [];
  let cursor = 0;
  let streams = 0;
  let length = 0;
  while (streams < MAX_STREAMS && length < PDF_TEXT_LIMIT) {
    const start = source.indexOf("stream", cursor);
    if (start < 0) break;
    let dataStart = start + "stream".length;
    if (source[dataStart] === "\r") dataStart += 1;
    if (source[dataStart] === "\n") dataStart += 1;
    const end = source.indexOf("endstream", dataStart);
    if (end < 0) break;
    cursor = end + "endstream".length;
    streams += 1;
    // A newline before `endstream` is not part of the stream; inflating it as if it were fails.
    let dataEnd = end;
    while (dataEnd > dataStart && (source[dataEnd - 1] === "\n" || source[dataEnd - 1] === "\r")) dataEnd -= 1;
    const raw = bytes.subarray(dataStart, dataEnd);
    if (raw.length === 0) continue;
    const inflated = await inflate(raw);
    const content = inflated ? LATIN1.decode(inflated) : LATIN1.decode(raw);
    if (!/BT|Tj|TJ/.test(content)) continue;
    for (const line of textFromContentStream(content)) {
      const clean = line.replace(/\s{2,}/g, " ").trim();
      if (!clean) continue;
      collected.push(clean);
      length += clean.length;
      if (length >= PDF_TEXT_LIMIT) break;
    }
  }

  const text = collected.join("\n").trim();
  if (!text) return { kind: "no_text_layer", pages };
  return { kind: "text", text: text.slice(0, PDF_TEXT_LIMIT), pages };
}

/** The line the router reads, so a document is content rather than an unreadable attachment. */
export function pdfMessageFor(name: string, outcome: PdfReadOutcome): string {
  switch (outcome.kind) {
    case "text":
      return `[محتوى الملف: ${name}]\n${outcome.text}`;
    case "no_text_layer":
      return `[ملف PDF من غير طبقة نص: ${name}] الملف ده صور مش نص، فمفيش كلام أقراه منه. لو فيه نسخة فيها نص ابعتهالي، أو قوللي محتاجه في إيه وأنا أشتغل عليه.`;
    case "unreadable":
      return `[ملف PDF ما اتفتحش: ${name}] السبب: ${outcome.reason}.`;
  }
}

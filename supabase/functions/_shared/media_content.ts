import { getDocument } from "npm:pdfjs-dist@4.10.38/legacy/build/pdf.mjs";
import { strFromU8, unzipSync } from "npm:fflate@0.8.2";

export const MAX_EXTRACTED_DOCUMENT_CHARS = 14000;
const MAX_PDF_PAGES = 40;

export class MediaProcessingError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "MediaProcessingError";
    this.code = code;
  }
}

function validateDocxCentralDirectory(bytes: Uint8Array): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const start = Math.max(0, bytes.length - 65557);
  let endOfCentralDirectory = -1;
  for (let index = bytes.length - 22; index >= start; index--) {
    if (view.getUint32(index, true) === 0x06054b50) { endOfCentralDirectory = index; break; }
  }
  if (endOfCentralDirectory < 0) throw new MediaProcessingError("invalid_docx", "ملف Word المضغوط غير صالح.");
  const entries = view.getUint16(endOfCentralDirectory + 10, true);
  let offset = view.getUint32(endOfCentralDirectory + 16, true);
  if (entries < 1 || entries > 1024 || offset >= bytes.length) throw new MediaProcessingError("invalid_docx", "بنية ملف Word غير مدعومة.");
  const decoder = new TextDecoder();
  let foundDocument = false;
  for (let index = 0; index < entries; index++) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) throw new MediaProcessingError("invalid_docx", "بنية ملف Word غير مدعومة.");
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const nameStart = offset + 46;
    const nameEnd = nameStart + nameLength;
    if (nameEnd > bytes.length) throw new MediaProcessingError("invalid_docx", "بنية ملف Word غير مدعومة.");
    const name = decoder.decode(bytes.subarray(nameStart, nameEnd));
    if (name === "word/document.xml") {
      if (uncompressedSize === 0xffffffff || uncompressedSize > 4 * 1024 * 1024) throw new MediaProcessingError("invalid_docx", "محتوى ملف Word كبير جدًا للتحليل.");
      foundDocument = true;
    }
    offset = nameEnd + extraLength + commentLength;
  }
  if (!foundDocument) throw new MediaProcessingError("invalid_docx", "ملف Word لا يحتوي على مستند DOCX قابل للقراءة.");
}

export async function fetchCloudinaryBytes(urlValue: string, maxBytes: number): Promise<Uint8Array> {
  let url: URL;
  try { url = new URL(urlValue); } catch { throw new MediaProcessingError("invalid_media_url", "رابط المرفق غير صالح."); }
  if (url.protocol !== "https:" || url.hostname !== "res.cloudinary.com" || url.username || url.password || url.port) {
    throw new MediaProcessingError("untrusted_media_url", "تعذر التحقق من مصدر المرفق.");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetch(url.toString(), { method: "GET", redirect: "error", signal: controller.signal });
    if (!response.ok) throw new MediaProcessingError("media_download_failed", `تعذر تنزيل المرفق (HTTP ${response.status}).`);
    const declaredLength = Number(response.headers.get("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) throw new MediaProcessingError("media_too_large", "حجم الملف أكبر من الحد المستخدم للتحليل.");
    const reader = response.body?.getReader();
    if (!reader) throw new MediaProcessingError("media_body_missing", "محتوى الملف غير متاح للتحليل.");
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new MediaProcessingError("media_too_large", "حجم الملف أكبر من الحد المستخدم للتحليل.");
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return bytes;
  } catch (error) {
    if (error instanceof MediaProcessingError) throw error;
    throw new MediaProcessingError("media_download_failed", "تعذر تنزيل المرفق بأمان.");
  } finally {
    clearTimeout(timer);
  }
}

function decodeXmlText(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, decimal) => String.fromCodePoint(Number.parseInt(decimal, 10)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

export function extractDocxText(bytes: Uint8Array, maxChars = MAX_EXTRACTED_DOCUMENT_CHARS): string {
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new MediaProcessingError("invalid_docx", "ملف Word غير صالح أو ليس بصيغة DOCX.");
  validateDocxCentralDirectory(bytes);
  let documentXml: Uint8Array | undefined;
  try {
    const files = unzipSync(bytes, { filter: (file) => file.name === "word/document.xml" });
    documentXml = files["word/document.xml"];
  } catch {
    throw new MediaProcessingError("invalid_docx", "تعذر قراءة ملف Word.");
  }
  if (!documentXml || documentXml.length > 4 * 1024 * 1024) throw new MediaProcessingError("invalid_docx", "تعذر العثور على نص Word أو أن محتواه كبير جدًا.");
  const xml = strFromU8(documentXml)
    .replace(/<w:tab\b[^>]*\/?\s*>/g, "\t")
    .replace(/<\/w:p\s*>/g, "\n")
    .replace(/<\/w:tr\s*>/g, "\n")
    .replace(/<\/w:tc\s*>/g, "\t")
    .replace(/<[^>]+>/g, "");
  const text = decodeXmlText(xml).replace(/[\t ]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim();
  if (!text) throw new MediaProcessingError("empty_docx", "لا يحتوي ملف Word على نص قابل للقراءة.");
  return text.slice(0, maxChars);
}

export async function extractPdfText(bytes: Uint8Array, maxChars = MAX_EXTRACTED_DOCUMENT_CHARS): Promise<string> {
  if (bytes.length < 5 || new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 1024))).indexOf("%PDF-") < 0) {
    throw new MediaProcessingError("invalid_pdf", "الملف المرفق ليس PDF صالحًا.");
  }
  let document: any = null;
  try {
    const task = getDocument({ data: bytes, useSystemFonts: false, isEvalSupported: false, disableFontFace: true, verbosity: 0 });
    document = await task.promise;
    const pageLimit = Math.min(document.numPages, MAX_PDF_PAGES);
    const pages: string[] = [];
    let totalChars = 0;
    for (let pageNumber = 1; pageNumber <= pageLimit && totalChars < maxChars; pageNumber++) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      const pageText = content.items.map((item: { str?: string }) => item.str ?? "").filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
      if (pageText) {
        const entry = `[صفحة ${pageNumber}]\n${pageText}`;
        pages.push(entry.slice(0, Math.max(0, maxChars - totalChars)));
        totalChars += entry.length;
      }
    }
    const text = pages.join("\n\n").slice(0, maxChars).trim();
    if (!text) throw new MediaProcessingError("scanned_pdf", "لم يُعثر على نص داخل PDF؛ يبدو أنه ممسوح ضوئيًا ويحتاج OCR.");
    return text;
  } catch (error) {
    if (error instanceof MediaProcessingError) throw error;
    throw new MediaProcessingError("pdf_extract_failed", "تعذر استخراج النص من PDF.");
  } finally {
    await document?.destroy().catch(() => undefined);
  }
}

/**
 * How much of a book is read in one go. Sized to a book, not to a turn: 400,000 characters is about
 * two hundred Arabic pages. A file longer than this is read up to the bound and the fact line says
 * how much of it was read, so a partial read is never presented as the whole.
 */
export const BOOK_TEXT_LIMIT = 400_000;

/** The most one sample may carry. A sample is a sense of the page, not the page. */
const SAMPLE_CHARS = 200;

export interface PdfSample {
  page: number;
  text: string;
}

export interface PdfDocumentText {
  /** The file's own page count, read from its page tree. Never the number of pages we opened. */
  numPages: number;
  text: string;
  /** How many pages were actually read. Equal to numPages when the whole file was read. */
  pagesRead: number;
  /** True when the bound stopped the read before the last page. */
  truncated: boolean;
  /** One sample from near the start, the middle and the end, each with its page number. */
  samples: PdfSample[];
}

/**
 * A PDF read as a document rather than as a prompt.
 *
 * Three things this does that the old single call could not:
 *   - the page count comes from the file's own page tree, so a three-hundred-page book is never
 *     described as forty pages;
 *   - the read is bounded by characters sized to a book, and says when the bound stopped it;
 *   - the samples are taken by position - first, middle, last page - so they are three different
 *     places in the book, not three lines from wherever the read happened to stop.
 */
export async function extractPdfDocument(
  bytes: Uint8Array,
  options: { maxChars?: number } = {},
): Promise<PdfDocumentText> {
  const maxChars = options.maxChars ?? BOOK_TEXT_LIMIT;
  if (bytes.length < 5 || new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 1024))).indexOf("%PDF-") < 0) {
    throw new MediaProcessingError("invalid_pdf", "الملف المرفق ليس PDF صالحًا.");
  }
  let document: any = null;
  try {
    const task = getDocument({ data: bytes, useSystemFonts: false, isEvalSupported: false, disableFontFace: true, verbosity: 0 });
    document = await task.promise;
    const numPages = Number(document.numPages ?? 0);
    const readPage = async (pageNumber: number): Promise<string> => {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      return content.items
        .map((item: { str?: string }) => item.str ?? "")
        .filter(Boolean)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
    };

    const pages: string[] = [];
    let totalChars = 0;
    let pagesRead = 0;
    for (let pageNumber = 1; pageNumber <= numPages && totalChars < maxChars; pageNumber++) {
      const pageText = await readPage(pageNumber);
      pagesRead = pageNumber;
      if (!pageText) continue;
      const entry = `[صفحة ${pageNumber}]\n${pageText}`;
      pages.push(entry.slice(0, Math.max(0, maxChars - totalChars)));
      totalChars += entry.length;
    }
    const text = pages.join("\n\n").slice(0, maxChars).trim();
    if (!text) {
      throw new MediaProcessingError("scanned_pdf", "لم يُعثر على نص داخل PDF؛ يبدو أنه ممسوح ضوئيًا ويحتاج OCR.");
    }

    // Three positions in the file, read on their own so the bound above cannot decide where they come
    // from. The last page is the file's last page, not the last one the read reached.
    const positions = [...new Set([1, Math.max(1, Math.ceil(numPages / 2)), Math.max(1, numPages)])];
    const samples: PdfSample[] = [];
    for (const page of positions) {
      try {
        const sample = await readPage(page);
        if (sample) samples.push({ page, text: sample.slice(0, SAMPLE_CHARS) });
      } catch {
        // A page that will not open is one missing sample, never a failed read.
      }
    }
    return { numPages, text, pagesRead, truncated: pagesRead < numPages, samples };
  } catch (error) {
    if (error instanceof MediaProcessingError) throw error;
    throw new MediaProcessingError("pdf_extract_failed", "تعذر استخراج النص من PDF.");
  } finally {
    await document?.destroy().catch(() => undefined);
  }
}

export interface PdfPageSource {
  /** The file's own page count. */
  totalPages: number;
  /** Reads a range of pages, in order. Null when the range is empty or nothing could be read. */
  readPages(from: number, to: number): Promise<{ text: string; pages: number[] } | null>;
}

/**
 * A PDF opened once, readable page range by page range.
 *
 * The turn reads what it can and stops; the job that follows reads the rest from the same file, so a
 * book is not defined by how much of it one message could carry. The ranges are inclusive and one
 * based, the way the page numbers in the file are.
 */
export async function openPdfPages(bytes: Uint8Array): Promise<PdfPageSource> {
  const task = getDocument({ data: bytes, useSystemFonts: false, isEvalSupported: false, disableFontFace: true, verbosity: 0 });
  const document: any = await task.promise;
  const totalPages = Number(document.numPages ?? 0);
  return {
    totalPages,
    async readPages(from: number, to: number) {
      const start = Math.max(1, Math.min(from, totalPages));
      const end = Math.max(start, Math.min(to, totalPages));
      const chunks: string[] = [];
      const pages: number[] = [];
      for (let pageNumber = start; pageNumber <= end; pageNumber++) {
        try {
          const page = await document.getPage(pageNumber);
          const content = await page.getTextContent();
          const pageText = content.items
            .map((item: { str?: string }) => item.str ?? "")
            .filter(Boolean)
            .join(" ")
            .replace(/\s+/g, " ")
            .trim();
          if (!pageText) continue;
          chunks.push(`[صفحة ${pageNumber}]\n${pageText}`);
          pages.push(pageNumber);
        } catch {
          // One page that will not open is one page missing, named by its absence in the coverage.
        }
      }
      if (chunks.length === 0) return null;
      return { text: chunks.join("\n\n"), pages };
    },
  };
}

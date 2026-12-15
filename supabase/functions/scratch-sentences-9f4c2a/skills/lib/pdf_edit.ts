// PDF operations our writer never had: merge, rotate, and a metadata read.
//
// Ported from the upstream `pdf` skill (anthropics/skills), which reaches for pypdf, qpdf and
// poppler. None of those exist in this runtime, so the operations that pdf-lib can do are the ones
// that came across: merge, rotate, metadata. OCR, table extraction and encryption are not here,
// because they cannot be.
//
// pdf-lib is imported on first use, exactly like the writer, so booting the router never pays for it.

const PDF_LIB = "npm:pdf-lib@1.17.1";

async function load(source: Uint8Array) {
  const { PDFDocument } = await import(PDF_LIB);
  return await PDFDocument.load(source, { ignoreEncryption: true });
}

export async function mergePdfs(sources: Uint8Array[]): Promise<Uint8Array> {
  if (sources.length < 2) throw new Error("pdf_merge_needs_two_files");
  const { PDFDocument } = await import(PDF_LIB);
  const output = await PDFDocument.create();
  for (const source of sources) {
    const document = await load(source);
    const pages = await output.copyPages(document, document.getPageIndices());
    for (const page of pages) output.addPage(page);
  }
  return await output.save();
}

export async function rotatePdf(source: Uint8Array, degrees: number): Promise<Uint8Array> {
  const step = Number.isFinite(degrees) ? Math.round(degrees / 90) * 90 : 90;
  const { degrees: pdfDegrees } = await import(PDF_LIB);
  const document = await load(source);
  for (const page of document.getPages()) {
    const current = page.getRotation().angle;
    page.setRotation(pdfDegrees((((current + step) % 360) + 360) % 360));
  }
  return await document.save();
}

export interface PdfMetadata {
  pages: number;
  title: string | null;
  author: string | null;
}

export async function readPdfMetadata(source: Uint8Array): Promise<PdfMetadata> {
  const document = await load(source);
  const text = (value: string | undefined): string | null =>
    typeof value === "string" && value.trim() ? value.trim() : null;
  return {
    pages: document.getPageCount(),
    title: text(document.getTitle()),
    author: text(document.getAuthor()),
  };
}

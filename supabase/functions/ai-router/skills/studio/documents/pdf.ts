// PDF writer for the documents function, based on research/pdf.ts with one addition: an optional
// table of contents. Layout is deterministic, so the build runs two passes: the first reserves the
// TOC pages and records the page every heading lands on, the second draws the TOC with real page
// numbers. Numbering itself is added to the heading text by the caller.
// Arabic lines go through reshaping + bidi reordering (../research/arabic.ts) so the left-to-right
// renderer draws them correctly, right-aligned.
import { PDFDocument, rgb, PDFName, PDFDict, PDFRawStream, PDFRef, type PDFFont, type PDFPage } from 'npm:pdf-lib@1.17.1';
// PORT FIX (smsm-ai, 2026-12-09): the pdf-lib build of fontkit ships no Arabic shaper, so every
// Arabic string threw "this.shaper.plan is not a function" inside embedFont/layout - the Studio
// source as-is cannot produce an Arabic PDF. The full fontkit build has the shaper, and with the
// pre-shaped text arabic.ts hands it the output is correct in both the page and the text layer
// (checked by rendering the page and by pdftotext). It wants a Buffer, not a Uint8Array.
import { Buffer } from 'node:buffer';
import fontkit from 'npm:fontkit@1.8.1';
import { arabicLine, arabicRuns } from '../research/arabic.ts';


// ---- Arabic text layer -------------------------------------------------------------------------
// The page is drawn in presentation forms (U+FE70-U+FEFF, U+FB50-U+FDFF) because pdf-lib draws a
// left-to-right string, and that part is right: it is what makes the page look correct. The text
// layer has to say the letters the customer typed, though. pdf-lib builds the font's ToUnicode map
// from the font's own cmap, so every glyph is registered under the form it was drawn with, and a
// customer who copies a line, searches inside the file, or extracts its text gets glyph forms back:
// the page looks perfect and is unusable.
//
// This rewrites those destinations to the ordinary code points (the NFKC form of each presentation
// form). The drawing is untouched - only the map that says what each glyph MEANS. Ligatures
// decompose correctly: a lam-alef glyph maps to two letters, which the format allows.
const PRESENTATION = /[\uFB50-\uFDFF\uFE70-\uFEFF]/;
const hexToText = (hex: string) => {
  let out = '';
  for (let i = 0; i + 4 <= hex.length; i += 4) out += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
  return out;
};
const textToHex = (s: string) => {
  let out = '';
  for (const ch of s) out += (ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0');
  return out;
};
async function pump(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream as never));
  return new Uint8Array(await out.arrayBuffer());
}
const inflate = (b: Uint8Array) => pump(b, new DecompressionStream('deflate'));
const deflate = (b: Uint8Array) => pump(b, new CompressionStream('deflate'));

/** Rewrite every embedded font's ToUnicode map so glyph forms point at the letters they stand for. */
async function letterToUnicode(doc: PDFDocument): Promise<void> {
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict)) continue;
    if (String(obj.get(PDFName.of('Type'))) !== '/Font') continue;
    const tu = obj.get(PDFName.of('ToUnicode'));
    if (!(tu instanceof PDFRef)) continue;
    const stream = doc.context.lookup(tu);
    if (!(stream instanceof PDFRawStream)) continue;
    const filter = String(stream.dict.get(PDFName.of('Filter')) ?? '');
    const raw = filter.includes('Flate') ? await inflate(stream.contents) : stream.contents;
    const text = new TextDecoder('latin1').decode(raw);
    let changed = 0;
    const fixed = text.replace(/^<([0-9A-Fa-f]{4})>[ ]*<([0-9A-Fa-f]{4,})>[ ]*$/gm, (line, src, dst) => {
      const asText = hexToText(dst);
      if (!PRESENTATION.test(asText)) return line;
      const plain = asText.normalize('NFKC');
      if (!plain || plain === asText) return line;
      changed++;
      return `<${src}> <${textToHex(plain)}>`;
    });
    if (!changed) continue;
    const bytes = await deflate(new TextEncoder().encode(fixed));
    const dict = stream.dict.clone(doc.context);
    dict.set(PDFName.of('Filter'), PDFName.of('FlateDecode'));
    dict.delete(PDFName.of('DecodeParms'));
    dict.set(PDFName.of('Length'), doc.context.obj(bytes.length));
    doc.context.assign(tu, PDFRawStream.of(dict, bytes));
  }
}

export interface DocFormat {
  font: 'traditional' | 'simplified' | 'arial' | 'times' | 'calibri';
  size: number; // body size in points
  spacing: number; // line spacing multiple (1, 1.15, 1.5, 2)
  heading: 'center' | 'right';
  cover?: { top: string[]; bottom: string[] };
}
export interface DocOptions {
  toc?: boolean; // insert a table of contents page after the cover/title
  tocTitle?: string; // "فهرس المحتويات" / "Contents"
}
export const DEFAULT_FORMAT: DocFormat = {
  font: 'traditional',
  size: 12,
  spacing: 1.15,
  heading: 'right',
};
// The PDF embeds a real font, so only fonts that carry the Arabic presentation forms work here:
// Amiri (serif, with a bold cut for headings) and Noto Naskh Arabic. Word uses font names instead.
const BASE = 'https://raw.githubusercontent.com/google/fonts/main/ofl/';
const FACES: Record<string, string[]> = {
  amiri: [BASE + 'amiri/Amiri-Regular.ttf', 'https://github.com/google/fonts/raw/main/ofl/amiri/Amiri-Regular.ttf'],
  amiriBold: [BASE + 'amiri/Amiri-Bold.ttf', 'https://github.com/google/fonts/raw/main/ofl/amiri/Amiri-Bold.ttf'],
  naskh: [BASE + 'notonaskharabic/NotoNaskhArabic%5Bwght%5D.ttf'],
};
export const pdfFace = (f: DocFormat['font']) =>
  f === 'simplified' || f === 'arial' || f === 'calibri' ? 'naskh' : 'amiri';

const fontCache = new Map<string, Promise<Uint8Array>>();
function getFontBytes(face: string): Promise<Uint8Array> {
  let p = fontCache.get(face);
  if (!p) {
    p = (async () => {
      let lastErr: unknown = null;
      for (const url of FACES[face]) {
        try {
          const r = await fetch(url);
          if (r.ok) return new Uint8Array(await r.arrayBuffer());
          lastErr = new Error('font http ' + r.status);
        } catch (e) {
          lastErr = e;
        }
      }
      fontCache.delete(face);
      throw lastErr ?? new Error('font_unavailable');
    })();
    fontCache.set(face, p);
  }
  return p;
}

// pdf-lib throws on glyphs the font lacks: drop emoji and other exotic ranges.
const sanitize = (s: string) =>
  s
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g, '')
    .replace(/[\u2190-\u21FF\u2300-\u27BF\uFE0F\u{1F000}-\u{1FAFF}]/gu, '');

const hasArabic = (s: string) => /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFEFF]/.test(s);

// Word widths are cached: shaping the whole candidate line for every added word made long
// documents blow the edge CPU limit. Arabic joins only inside a word, so widths add up.
const widthCache = new WeakMap<PDFFont, Map<string, number>>();
function wordWidth(font: PDFFont, w: string, size: number): number {
  let m = widthCache.get(font);
  if (!m) widthCache.set(font, (m = new Map()));
  const k = size + '|' + w;
  let v = m.get(k);
  if (v === undefined) {
    v = font.widthOfTextAtSize(hasArabic(w) ? arabicLine(w) : w, size);
    m.set(k, v);
  }
  return v;
}

function wrapLine(font: PDFFont, logical: string, size: number, maxWidth: number): string[] {
  const words = logical.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  const space = font.widthOfTextAtSize(' ', size);
  let cur = '';
  let curW = 0;
  for (const w of words) {
    const ww = wordWidth(font, w, size);
    if (cur && curW + space + ww > maxWidth) {
      lines.push(cur);
      cur = w;
      curW = ww;
    } else {
      curW = cur ? curW + space + ww : ww;
      cur = cur ? cur + ' ' + w : w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function drawLine(
  page: PDFPage,
  font: PDFFont,
  logical: string,
  size: number,
  y: number,
  opts: { width: number; margin: number; center?: boolean; indent?: number; color?: [number, number, number] }
) {
  const ar = hasArabic(logical);
  // An Arabic line is drawn run by run (arabicRuns): handing fontkit one whole pre-reversed string
  // made it guess the direction from the first letter, so lines starting with Latin came out mirrored.
  const runs = ar ? arabicRuns(logical) : [{ fed: logical, rtl: false }];
  const w = runs.reduce((s, r) => s + font.widthOfTextAtSize(r.fed, size), 0);
  const ind = opts.indent ?? 0;
  let x = ar ? Math.max(opts.margin, opts.width - opts.margin - ind - w) : opts.margin + ind;
  if (opts.center) x = Math.max(opts.margin, (opts.width - w) / 2);
  const c = opts.color ?? [0.13, 0.13, 0.13];
  for (const r of runs) {
    page.drawText(r.fed, { x, y, size, font, color: rgb(c[0], c[1], c[2]) });
    x += font.widthOfTextAtSize(r.fed, size);
  }
}

// ---------------------------------------------------------------------------------------------
// Content normalisation. The model writes markdown into a field this line-based renderer reads, and
// the delivered PDF carried four defects the .docx writer had already been taught to avoid: a literal
// "##" printed mid-line, the title printed twice, a heading marker left glued to its word, and the
// dotted placeholder «التاريخ: ........» printed as the letter's date. Every fix lives here, at the
// writer, so a document built by any caller (agent, study, creative-docs) renders the same way.
// ---------------------------------------------------------------------------------------------
const AR_MONTHS = ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];

/** Today in Cairo, written the way an Arabic letter writes it. Mirrors serverDateStamp in
 *  agent/invention_guard.ts; kept local so this file carries none of the agent module. */
export function cairoDateStamp(now: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    }).formatToParts(now);
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    const d = get('day');
    const m = get('month');
    const y = get('year');
    if (d > 0 && m > 0 && y > 0) return `${d} ${AR_MONTHS[m - 1] ?? ''} ${y}`;
  } catch {
    /* fall through to the plain clock */
  }
  return `${now.getDate()} ${AR_MONTHS[now.getMonth()] ?? ''} ${now.getFullYear()}`;
}

// «التاريخ: ........» is a placeholder the customer can see. The day a letter was written is the day
// it was written, so the server clock fills it; dots never reach the file.
const DOTTED_DATE_LINE = /^([ \t]*(?:[-*•][ \t]*)?(?:التاريخ|تاريخ|Date)[ \t]*[:：][ \t]*)[.…_\-\s]{3,}[ \t]*$/i;

/** The content as lines this renderer can read: one heading per line, no marker glued to its word,
 *  no heading that only repeats the title, and no dotted date left as dots. */
export function normaliseDocLines(content: string, title = ''): string[] {
  const stamp = cairoDateStamp();
  // A heading the model wrote inside a paragraph ("... نص ## عنوان ...") is a heading, not text.
  // The character before the marker may not be "#": otherwise the marker eats itself and "## x"
  // becomes "#" then "# x", which is how the .docx pre-break mangles a line that starts a heading.
  const broken = String(content ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/([^\n#])[ \t]*(#{1,3})[ \t]+/g, '$1\n$2 ');
  const norm = (s: string) => s.replace(/\s+/g, ' ').replace(/[#*_]/g, '').trim();
  const titleNorm = norm(title);
  const out: string[] = [];
  for (const raw of broken.split('\n')) {
    const line = raw.trimEnd();
    const dotted = DOTTED_DATE_LINE.exec(line);
    if (dotted) {
      out.push(dotted[1] + stamp);
      continue;
    }
    // "##عنوان" with no space after the marker is still a heading; "#1" is a number, not one, and a
    // marker followed by another marker is not a heading at all.
    const head = /^[ \t]*(#{1,6})(?:[ \t]+|(?=[^\s\d#]))(.*)$/.exec(line);
    if (head) {
      const text = head[2].trim();
      if (!text) continue;
      // The renderer draws a level-1 and a level-2 heading; deeper levels read as level 2.
      out.push(head[1].slice(0, 2) + ' ' + text);
      continue;
    }
    // A line that is nothing but markers is not a heading: it must not print as "##".
    if (/^[ \t]*#{1,6}[ \t]*$/.test(line)) continue;
    out.push(line);
  }
  // The title is drawn above the body, so a heading (or a first line) that repeats it is a duplicate.
  const isHead = (l: string) => l.startsWith('# ') || l.startsWith('## ');
  const kept = titleNorm
    ? out.filter((l) => !isHead(l) || norm(l.replace(/^#+\s*/, '')) !== titleNorm)
    : out;
  if (titleNorm) {
    const first = kept.findIndex((l) => l.trim() !== '');
    if (first >= 0 && !isHead(kept[first]) && norm(kept[first]) === titleNorm) kept.splice(first, 1);
  }
  return kept;
}

interface TocEntry {
  text: string;
  level: 1 | 2;
  page: number; // 1-based, filled by pass 1
}

/** Build a PDF document (A4) from a title and markdown-ish content, following the chosen format. */
export async function buildPdf(
  title: string,
  content: string,
  fmt: DocFormat = DEFAULT_FORMAT,
  opts: DocOptions = {}
): Promise<Uint8Array> {
  const W = 595.28;
  const H = 841.89;
  const margin = 56;
  const maxWidth = W - margin * 2;
  const LH = 1.4 * fmt.spacing; // line height as a multiple of the font size
  const body = fmt.size;

  const lines = normaliseDocLines(content, title);
  // TOC entries: level-1 and level-2 headings, in order. Page numbers come from pass 1.
  const entries: TocEntry[] = opts.toc
    ? lines
        .filter((l) => l.startsWith('# ') || l.startsWith('## '))
        .map((l) => ({
          text: sanitize(l.replace(/^#+\s*/, '')).trim().slice(0, 90),
          level: (l.startsWith('## ') ? 2 : 1) as 1 | 2,
          page: 0,
        }))
        .filter((e) => e.text)
    : [];
  const tocSize = body + 1;
  const tocLineH = tocSize * 1.9;
  const perTocPage = Math.max(4, Math.floor((H - margin * 2 - tocSize * 3) / tocLineH));
  const tocPages = entries.length ? Math.max(1, Math.ceil(entries.length / perTocPage)) : 0;

  const OFF = Object.fromEntries(
    'ccmp locl rlig liga calt clig kern mark mkmk curs init medi fina isol dlig rclt abvs blws dist'
      .split(' ')
      .map((k) => [k, false])
  );
  const face = pdfFace(fmt.font);
  const [fontBytes, boldBytes] = await Promise.all([
    getFontBytes(face),
    face === 'amiri' ? getFontBytes('amiriBold') : Promise.resolve(null),
  ]);

  /** One full render. When `filled` the TOC pages get their entries with page numbers. */
  async function render(filled: boolean): Promise<PDFDocument> {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    // Text is already shaped by arabic.ts (presentation forms), so the font's own layout features
    // are switched off: they cost about 8x the CPU and would only re-shape it.
    const font = await doc.embedFont(Buffer.from(fontBytes) as any, { features: OFF });
    const bold = boldBytes ? await doc.embedFont(Buffer.from(boldBytes) as any, { features: OFF }) : font;

    let pageIndex = 0;
    let page = doc.addPage([W, H]);
    let y = H - margin;

    const coverLines = fmt.cover ? [...fmt.cover.top, ...fmt.cover.bottom] : [];
    if (coverLines.length) {
      const put = (t: string, size: number, yy: number, f: PDFFont) => {
        const c = sanitize(t).trim();
        if (!c) return yy;
        for (const line of wrapLine(f, c, size, maxWidth)) {
          yy -= size * 1.7;
          drawLine(page, f, line, size, yy, { width: W, margin, center: true });
        }
        return yy;
      };
      let yy = H - 140;
      for (const t of fmt.cover!.top) yy = put(t, 16, yy, bold) - 8;
      yy = Math.min(yy, H * 0.58) - 30;
      yy = put(title, 24, yy, bold) - 70;
      yy = Math.min(yy, H * 0.3);
      fmt.cover!.bottom.forEach((t, i) => {
        yy = put(t, i % 2 ? 15 : 13, yy, i % 2 ? bold : font) - (i % 2 ? 14 : 2);
      });
      page = doc.addPage([W, H]);
      pageIndex++;
      y = H - margin;
    }

    const newPage = () => {
      page = doc.addPage([W, H]);
      pageIndex++;
      y = H - margin;
    };
    const ensureSpace = (needed: number) => {
      if (y - needed < margin) newPage();
    };
    const emit = (logical: string, size: number, gap: number, f: PDFFont = font, center = false) => {
      const clean = sanitize(logical).trim();
      if (!clean) {
        y -= gap / 2;
        return;
      }
      for (const line of wrapLine(f, clean, size, maxWidth)) {
        ensureSpace(size * LH + 4);
        y -= size * LH;
        drawLine(page, f, line, size, y, { width: W, margin, center });
      }
      y -= gap;
    };

    // TOC pages: reserved in both passes so page numbers are stable; filled only in pass 2.
    if (tocPages) {
      let drawn = 0;
      for (let tp = 0; tp < tocPages; tp++) {
        if (filled) {
          let yy = H - margin - tocSize * 1.6;
          drawLine(page, bold, opts.tocTitle || 'Contents', tocSize + 3, yy, {
            width: W,
            margin,
            center: true,
          });
          yy -= tocSize * 2.2;
          while (drawn < entries.length && drawn < (tp + 1) * perTocPage) {
            const e = entries[drawn++];
            const num = String(e.page);
            const ind = e.level === 2 ? 20 : 0;
            const f = e.level === 2 ? font : bold;
            drawLine(page, f, e.text, tocSize, yy, { width: W, margin, indent: ind });
            // The page number sits at the outer (left) edge, Latin digits render fine in Amiri/Naskh.
            page.drawText(num, {
              x: margin,
              y: yy,
              size: tocSize,
              font,
              color: rgb(0.35, 0.35, 0.35),
            });
            yy -= tocLineH;
          }
        }
        newPage();
      }
    }

    const hc = fmt.heading === 'center';
    if (!coverLines.length && title.trim()) emit(title, body + 7, 14, bold, true);
    let head = 0;
    for (const raw of lines) {
      const line = raw.trimEnd();
      if (line.startsWith('## ') || line.startsWith('# ')) {
        const level = line.startsWith('## ') ? 2 : 1;
        const hSize = level === 2 ? body + 2 : body + 4;
        if (level === 1) y -= 6;
        ensureSpace(hSize * LH + 4);
        // Record where this heading lands (pass 1 fills the page numbers used by pass 2).
        if (!filled && head < entries.length) entries[head].page = pageIndex + 1;
        head++;
        if (level === 2) emit(line.slice(3), hSize, 8, bold, hc);
        else emit(line.slice(2), hSize, 10, bold, hc);
      } else if (/^[-*•] /.test(line)) emit('• ' + line.slice(2), body, 4);
      else emit(line, body, 5);
    }
    // flush() is what embeds the fonts, and the ToUnicode map exists only once they are embedded,
    // so the text layer is corrected here: after the drawing, before the document is written.
    await doc.flush();
    await letterToUnicode(doc);
    return doc;
  }

  if (!tocPages) return new Uint8Array(await (await render(true)).save());
  await render(false); // pass 1: collect heading page numbers
  return new Uint8Array(await (await render(true)).save()); // pass 2: draw the real TOC
}


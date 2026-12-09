// Copy of agent/docx.ts, kept inside the research function so it deploys on its own.
// Minimal .docx writer: builds a real OOXML package (ZIP, stored entries) with
// RTL Arabic paragraphs. Word/LibreOffice/Google Docs all do the shaping and
// bidi themselves, so the text stays in logical order here.
//
// Direction: a paragraph is RTL when its text is Arabic, and inside it every Latin run is
// wrapped in U+2066 (LRI) ... U+2069 (PDI). Without those isolates Word reorders the run —
// "2026-12-05" comes out "05-12-2026" and site names jump to the wrong end of the line.

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Build a ZIP (no compression) from name -> bytes. */
export function zipStore(entries: Record<string, Uint8Array>): Uint8Array {
  const enc = new TextEncoder();
  const names = Object.keys(entries);
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const u16 = (v: number) => new Uint8Array([v & 0xff, (v >> 8) & 0xff]);
  const u32 = (v: number) =>
    new Uint8Array([v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff]);
  const cat = (arrs: Uint8Array[]) => {
    const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0));
    let o = 0;
    for (const a of arrs) {
      out.set(a, o);
      o += a.length;
    }
    return out;
  };
  for (const name of names) {
    const data = entries[name];
    const nameBytes = enc.encode(name);
    const crc = crc32(data);
    const local = cat([
      u32(0x04034b50),
      u16(20),
      u16(0x0800),
      u16(0),
      u16(0),
      u16(0),
      u32(crc),
      u32(data.length),
      u32(data.length),
      u16(nameBytes.length),
      u16(0),
      nameBytes,
      data,
    ]);
    parts.push(local);
    central.push(
      cat([
        u32(0x02014b50),
        u16(20),
        u16(20),
        u16(0x0800),
        u16(0),
        u16(0),
        u16(0),
        u32(crc),
        u32(data.length),
        u32(data.length),
        u16(nameBytes.length),
        u16(0),
        u16(0),
        u16(0),
        u16(0),
        u32(0),
        u32(offset),
        nameBytes,
      ])
    );
    offset += local.length;
  }
  const centralDir = cat(central);
  const end = cat([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(names.length),
    u16(names.length),
    u32(centralDir.length),
    u32(offset),
    u16(0),
  ]);
  return cat([...parts, centralDir, end]);
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface DocxFormat {
  font: string; // Word font name
  size: number;
  spacing: number;
  heading: 'center' | 'right';
  rtl?: boolean; // false for left-to-right languages
  cover?: { top: string[]; bottom: string[] };
}
/** The references section: a new page, one real numbered list item per entry. */
export interface DocxRefs {
  heading: string;
  items: { n: number; head: { t: string; rtl: boolean }[]; tail: { t: string; rtl: boolean }[]; rtl?: boolean }[];
  note?: { heading: string; body: string };
}
export const WORD_FONTS: Record<string, string> = {
  traditional: 'Traditional Arabic',
  simplified: 'Simplified Arabic',
  arial: 'Arial',
  times: 'Times New Roman',
  calibri: 'Calibri',
};

const ARABIC_RANGES: [number, number][] = [
  [0x0600, 0x06ff],
  [0x0750, 0x077f],
  [0x08a0, 0x08ff],
  [0xfb50, 0xfdff],
  [0xfe70, 0xfeff],
];
const isArabicCp = (cp: number) => ARABIC_RANGES.some(([a, b]) => cp >= a && cp <= b);
const hasArabic = (s: string) => [...s].some((c) => isArabicCp(c.codePointAt(0)!));

const LRI = '\u2066'; // left-to-right isolate
const RLI = '\u2067'; // right-to-left isolate
const PDI = '\u2069'; // pop directional isolate

type Piece = { kind: 'rtl' | 'ltr' | 'space'; text: string };

/**
 * Split text into runs that each hold one script. A space between two words of the same script
 * stays inside that run; between two scripts it becomes its own neutral run, so it is neither
 * swallowed by the isolate nor left out.
 */
function directionRuns(text: string): Piece[] {
  const out: Piece[] = [];
  for (const word of text.match(/\S+/g) ?? []) {
    const kind: Piece['kind'] = hasArabic(word) ? 'rtl' : 'ltr';
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.text += ' ' + word;
    else {
      if (last) out.push({ kind: 'space', text: ' ' });
      out.push({ kind, text: word });
    }
  }
  return out;
}

function runProps(f: DocxFormat, size: number, bold: boolean, rtl: boolean): string {
  const font = `<w:rFonts w:ascii="${esc(f.font)}" w:hAnsi="${esc(f.font)}" w:cs="${esc(f.font)}"/>`;
  const sz = Math.round(size * 2); // half-points
  return `<w:rPr>${font}${bold ? '<w:b/><w:bCs/>' : ''}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>${rtl ? '<w:rtl/>' : ''}</w:rPr>`;
}

/** Runs for one line of text: Arabic runs as RTL, every Latin run isolated LTR. */
function runsFor(text: string, f: DocxFormat, size: number, bold = false): string {
  return directionRuns(text)
    .map((r) => {
      if (r.kind === 'space')
        return `<w:r>${runProps(f, size, bold, false)}<w:t xml:space="preserve">${esc(r.text)}</w:t></w:r>`;
      const body = r.kind === 'rtl' ? esc(r.text) : esc(LRI + r.text + PDI);
      return `<w:r>${runProps(f, size, bold, r.kind === 'rtl')}<w:t xml:space="preserve">${body}</w:t></w:r>`;
    })
    .join('');
}

const pageBreakRun = () => '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';

function paragraph(
  text: string,
  size: number,
  bold: boolean,
  f: DocxFormat,
  opts: {
    center?: boolean;
    after?: number;
    before?: number;
    spacing?: boolean;
    style?: 'Heading1' | 'Heading2';
    numId?: number;
    left?: number;
  } = {}
): string {
  const rtl = f.rtl !== false;
  const ppr =
    (opts.style ? `<w:pStyle w:val="${opts.style}"/>` : '') +
    (opts.numId ? `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${opts.numId}"/></w:numPr>` : '') +
    (rtl ? '<w:bidi/>' : '') +
    `<w:spacing w:before="${opts.before ?? 0}" w:after="${opts.after ?? 120}"` +
    (opts.spacing === false ? '' : ` w:line="${Math.round(240 * f.spacing)}" w:lineRule="auto"`) +
    `/>` +
    (opts.left ? `<w:ind w:${rtl ? 'right' : 'left'}="${opts.left}" w:hanging="${opts.left}"/>` : '') +
    // OOXML's w:jc values are logical: "left" is the start side (right in an RTL paragraph),
    // "right" is the end side. "left" therefore aligns RTL text to the right margin in Word,
    // LibreOffice and Google Docs alike, and leaves the other edge ragged.
    `<w:jc w:val="${opts.center ? 'center' : 'left'}"/>` +
    runProps(f, size, bold, rtl);
  return `<w:p><w:pPr>${ppr}</w:pPr>${runsFor(text, f, size, bold)}</w:p>`;
}

/** One numbered list item: the whole entry as one flowing paragraph. */
/** One reference entry, one run per field: the paragraph keeps the order, the runs keep the script.
 *  Isolates inside a single run let the renderer reorder fields; explicit runs do not. */
/** References as a borderless two-column table: one number column on the right for every entry,
 *  the entry text beside it keeping its own direction. A number inside a per-entry paragraph
 *  drifts to the left for a Latin title; a column does not. */
function refTable(
  rows: { n: number; head: { t: string; rtl: boolean }[]; tail: { t: string; rtl: boolean }[]; rtl?: boolean }[],
  f: DocxFormat,
  size: number
): string {
  const docRtl = f.rtl !== false;
  const lineHeight = Math.round(240 * f.spacing);
  const body = rows
    .map((item) => {
      const er = item.rtl ?? docRtl;
      const numP =
        `<w:p><w:pPr><w:bidi/><w:spacing w:before="0" w:after="0" w:line="${lineHeight}" w:lineRule="auto"/>` +
        `<w:jc w:val="left"/>${runProps(f, size, true, true)}</w:pPr>` +
        `<w:r>${runProps(f, size, true, true)}<w:t xml:space="preserve">${esc(`[${item.n}]`)}</w:t></w:r></w:p>`;
      const entry =
        fieldParagraph(item.head, f, size, 1, false, er) +
        fieldParagraph(item.tail, f, size, 1, false, er);
      return (
        '<w:tr><w:tc><w:tcPr><w:tcW w:w="760" w:type="dxa"/></w:tcPr>' + numP + '</w:tc>' +
        '<w:tc><w:tcPr><w:tcW w:w="8400" w:type="dxa"/></w:tcPr>' + entry + '</w:tc></w:tr>'
      );
    })
    .join('');
  return (
    '<w:tbl><w:tblPr><w:tblW w:w="9160" w:type="dxa"/><w:bidiVisual/>' +
    '<w:tblBorders><w:top w:val="none"/><w:left w:val="none"/><w:bottom w:val="none"/>' +
    '<w:right w:val="none"/><w:insideH w:val="none"/><w:insideV w:val="none"/></w:tblBorders>' +
    '<w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar>' +
    '</w:tblPr><w:tblGrid><w:gridCol w:w="760"/><w:gridCol w:w="8400"/></w:tblGrid>' +
    body +
    '</w:tbl>'
  );
}

function fieldParagraph(
  fields: { t: string; rtl: boolean }[],
  f: DocxFormat,
  size: number,
  numId: number,
  numbered: boolean,
  entryRtl?: boolean
): string {
  const docRtl = entryRtl ?? f.rtl !== false;
  const parts = fields.map((x) => ({ t: x.t.trim(), rtl: x.rtl })).filter((x) => x.t);
  if (!parts.length) return '';
  const lineHeight = Math.round(240 * f.spacing);
  const num = numbered ? `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${numId}"/></w:numPr>` : '';
  const ppr =
    num +
    (docRtl ? '<w:bidi/>' : '') +
    `<w:spacing w:before="0" w:after="${numbered ? 0 : 120}" w:line="${lineHeight}" w:lineRule="auto"/>` +
    `<w:jc w:val="left"/>` +
    runProps(f, size, false, docRtl);
  const body = parts
    .map((field, i) => {
      const space = i ? `<w:r>${runProps(f, size, false, false)}<w:t xml:space="preserve"> </w:t></w:r>` : '';
      const text = field.rtl ? `${RLI}${esc(field.t)}${PDI}` : `${LRI}${esc(field.t)}${PDI}`;
      return `${space}<w:r>${runProps(f, size, false, field.rtl)}<w:t xml:space="preserve">${text}</w:t></w:r>`;
    })
    .join('');
  return `<w:p><w:pPr>${ppr}</w:pPr>${body}</w:p>`;
}

function listItem(entry: string, f: DocxFormat, size: number, numId: number): string {
  const rtl = f.rtl !== false;
  const body = runsFor(entry, f, size);
  const ppr =
    `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${numId}"/></w:numPr>` +
    (rtl ? '<w:bidi/>' : '') +
    `<w:spacing w:before="0" w:after="80" w:line="${Math.round(240 * f.spacing)}" w:lineRule="auto"/>` +
    `<w:jc w:val="left"/>` +
    runProps(f, size, false, rtl);
  return `<w:p><w:pPr>${ppr}</w:pPr>${body}</w:p>`;
}

function stylesXml(f: DocxFormat): string {
  const font = `<w:rFonts w:ascii="${esc(f.font)}" w:hAnsi="${esc(f.font)}" w:cs="${esc(f.font)}"/>`;
  const sz = Math.round(f.size * 2);
  const heading = (id: 'Heading1' | 'Heading2', name: string, lvl: number, bump: number) =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>` +
    `<w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>` +
    `<w:pPr><w:keepNext/><w:keepLines/>` +
    (f.rtl === false ? '' : '<w:bidi/>') +
    `<w:spacing w:before="${bump ? 240 : 160}" w:after="120"/><w:outlineLvl w:val="${lvl}"/></w:pPr>` +
    `<w:rPr>${font}<w:b/><w:bCs/><w:sz w:val="${sz + bump}"/><w:szCs w:val="${sz + bump}"/></w:rPr></w:style>`;
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:docDefaults><w:rPrDefault><w:rPr>${font}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>` +
    heading('Heading1', 'heading 1', 0, 4) +
    heading('Heading2', 'heading 2', 1, 2) +
    `</w:styles>`
  );
}

/** A real ordered list: Word generates the numbers, so they cannot drift from the entries. */
function numberingXml(f: DocxFormat): string {
  const rtl = f.rtl !== false;
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/>` +
    `<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="[%1]"/>` +
    `<w:lvlJc w:val="${rtl ? 'right' : 'left'}"/><w:pPr>${rtl ? '<w:bidi/>' : ''}</w:pPr>` +
    `<w:rPr><w:rFonts w:ascii="${esc(f.font)}" w:hAnsi="${esc(f.font)}" w:cs="${esc(f.font)}"/><w:b/><w:bCs/></w:rPr></w:lvl>` +
    `</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`
  );
}

/** Build a .docx: '# ' and '## ' lines become headings, blank lines split paragraphs. */
export function buildDocx(
  title: string,
  content: string,
  f: DocxFormat = { font: 'Traditional Arabic', size: 12, spacing: 1.15, heading: 'right' },
  refs?: DocxRefs
): Uint8Array {
  const body: string[] = [];
  const hc = f.heading === 'center';
  if (f.cover) {
    body.push(`<w:p><w:pPr><w:spacing w:before="1800"/></w:pPr></w:p>`);
    for (const t of f.cover.top) body.push(paragraph(t, 16, true, f, { center: true, after: 160 }));
    body.push(paragraph(title.trim(), 26, true, f, { center: true, before: 1600, after: 1800 }));
    f.cover.bottom.forEach((t, i) =>
      body.push(paragraph(t, i % 2 ? 15 : 13, !!(i % 2), f, { center: true, after: i % 2 ? 200 : 40 }))
    );
    body.push(pageBreakRun());
  } else if (title.trim()) body.push(paragraph(title.trim(), f.size + 6, true, f, { center: true }));
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    if (line.startsWith('## '))
      body.push(paragraph(line.slice(3), f.size + 2, true, f, { center: hc, style: 'Heading2' }));
    else if (line.startsWith('# '))
      body.push(paragraph(line.slice(2), f.size + 4, true, f, { center: hc, style: 'Heading1' }));
    else if (/^[-*•] /.test(line)) body.push(paragraph('• ' + line.slice(2), f.size, false, f));
    else body.push(paragraph(line, f.size, false, f));
  }

  // ---- references: a new page, then one real numbered list item per source ----
  if (refs) {
    body.push(pageBreakRun());
    body.push(paragraph(refs.heading, f.size + 4, true, f, { center: hc, style: 'Heading1' }));
    // A long source list steps down so it stays on one page, the same way the PDF does.
    const rows: { n: number; head: { t: string; rtl: boolean }[]; tail: { t: string; rtl: boolean }[]; rtl?: boolean }[] = [];
    const nr = refs.items.length;
    const refSize = nr <= 12 ? Math.max(9, f.size - 2) : nr <= 20 ? 9 : 8;
    for (const item of refs.items) {
      rows.push(item);
    }
    // Plain entries, no numbers and no table: nothing in the body points at a number.
    for (const item of rows) {
      const er = item.rtl ?? (f.rtl !== false);
      body.push(fieldParagraph(item.head, f, refSize, 1, false, er));
      body.push(fieldParagraph(item.tail, f, refSize, 1, false, er));
    }
    if (refs.note) {
      const ns = nr > 12 ? Math.max(9, f.size - 3) : f.size;
      body.push(paragraph(refs.note.heading, ns, true, f, { center: hc, before: 240 }));
      body.push(paragraph(refs.note.body, ns - 1, false, f));
    }
  }

  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:body>${body.join('')}` +
    `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>` +
    `</w:body></w:document>`;

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
    `<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>` +
    `</Types>`;

  const rels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
    `</Relationships>`;

  const docRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>` +
    `</Relationships>`;

  const enc = new TextEncoder();
  return zipStore({
    '[Content_Types].xml': enc.encode(contentTypes),
    '_rels/.rels': enc.encode(rels),
    'word/document.xml': enc.encode(documentXml),
    'word/_rels/document.xml.rels': enc.encode(docRels),
    'word/styles.xml': enc.encode(stylesXml(f)),
    'word/numbering.xml': enc.encode(numberingXml(f)),
  });
}

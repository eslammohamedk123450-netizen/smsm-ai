// Minimal .docx writer: builds a real OOXML package (ZIP, stored entries) with
// RTL Arabic paragraphs. Word/LibreOffice/Google Docs all do the shaping and
// bidi themselves, so the text stays in logical order here.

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

import { parseBlocks, parseInline } from '../_shared/markdown.ts';
import { blocksToWord } from '../_shared/docx_blocks.ts';

const NSW = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

/** Build a .docx from markdown: headings (# to ###), **bold**, *italic*, bulleted and numbered
 *  lists and pipe tables become real Word structure; no raw markup reaches the file. */
export interface DocxOptions {
  /** "a4" (the default here) or "letter". */
  pageSize?: "a4" | "letter";
  orientation?: "portrait" | "landscape";
  /** A real Word table-of-contents field, filled by Word when the file opens. */
  toc?: boolean;
}

export function buildDocx(title: string, content: string, options: DocxOptions = {}): Uint8Array {
  const SIZE = 11;
  const FONT = 'Arial';
  const blocks = parseBlocks(
    // A model often writes a heading inside a paragraph ("... ## نص الخطاب الأستاذ أحمد ..."), and a
    // line-based parser then prints the marker as text: the delivered thank-you letter carried five
    // literal "##". Break before any heading marker that follows text, so the structure the model
    // emitted becomes the structure Word shows, and the marker itself never reaches the file.
    String(content ?? '').replace(/([^\n])[ \t]*(#{1,3})[ \t]+/g, '$1\n$2 ')
  );
  const t0 = title.trim();
  // A heading that repeats the document title is printed once, wherever the model repeated it.
  const normHead = (s: string) => s.replace(/\s+/g, ' ').replace(/[#*_]/g, '').trim();
  if (t0) {
    for (let i = blocks.length - 1; i >= 0; i--) {
      const b = blocks[i];
      if (b.t === 'h' && normHead(b.runs.map((r: { text: string }) => r.text).join('')) === normHead(t0))
        blocks.splice(i, 1);
    }
  }
  // The model often repeats the title as its first heading: print it once.
  const firstText = blocks.length && blocks[0].t === 'h' ? blocks[0].runs.map((r: { text: string }) => r.text).join('').trim() : '';
  if (t0 && firstText !== t0)
    blocks.unshift({ t: 'h', level: 1, runs: parseInline(t0).map((r) => ({ ...r, bold: true })) });
  // A heading marker never reaches the file, whatever shape the model wrote it in: the delivered
  // deck-script docx of 6 Dec carried «# الشريحة الأولى: ...» as a Heading1 whose text still began
  // with '#', which is the marker the reader was never supposed to see.
  for (const b of blocks as any[]) {
    const runs = b?.runs;
    if ((b.t === 'h' || b.t === 'p') && Array.isArray(runs) && runs.length && typeof runs[0].text === 'string')
      runs[0].text = runs[0].text.replace(/^\s*#{1,6}[ \t]*/, '');
  }
  // A deck script pasted into a Word ask: a heading that is only «الشريحة الأولى» or «Slide 3» names
  // the container, not the section. The line under it is the section title, so it takes the heading
  // and the marker goes.
  const SLIDE_HEAD =
    /^\s*(?:ال)?شريح(?:ة|ه)\s+(?:ال)?(?:اولي|أولى|ثانيه|ثانية|ثالثه|ثالثة|رابعه|رابعة|خامسه|خامسة|سادسه|سادسة|سابعه|سابعة|ثامنه|ثامنة|تاسعه|تاسعة|عاشره|عاشرة|\d{1,2})\s*[:：]?\s*$|^\s*slide\s*\d{1,2}\s*[:：]?\s*$/i;
  for (let i = blocks.length - 1; i >= 0; i--) {
    const b: any = blocks[i];
    if (b.t !== 'h') continue;
    const text = b.runs.map((r: any) => r.text).join('').trim();
    // «الشريحة الثانية: تحديد الأهداف» written without the space after the marker lands as one
    // paragraph, so the marker is cut off the front and the section title keeps the heading.
    const cut = text.replace(
      /^(?:ال)?شريح(?:ة|ه)\s+(?:ال)?(?:اولي|أولى|ثانيه|ثانية|ثالثه|ثالثة|رابعه|رابعة|خامسه|خامسة|سادسه|سادسة|سابعه|سابعة|ثامنه|ثامنة|تاسعه|تاسعة|عاشره|عاشرة|\d{1,2})\s*[:：]\s*/,
      ''
    ).trim();
    if (cut && cut !== text) {
      b.runs = parseInline(cut).map((r: any) => ({ ...r, bold: true }));
      continue;
    }
    if (!SLIDE_HEAD.test(text)) continue;
    const next: any = blocks[i + 1];
    const nextText = next && next.t === 'p' ? next.runs.map((r: any) => r.text).join('').trim() : '';
    if (nextText && nextText.length <= 90 && !/[.؟!]$/.test(nextText)) {
      b.runs = parseInline(nextText).map((r: any) => ({ ...r, bold: true }));
      blocks.splice(i + 1, 1);
    } else blocks.splice(i, 1);
  }
  // The model's own title and subtitle often repeat the title line: «عرض تقديمي عن إدارة الوقت» was
  // followed by «عرض تقديمي» and «إدارة الوقت بفعالية» before the body began.
  if (t0) {
    const tw = new Set(normHead(t0).split(/\s+/).filter(Boolean));
    for (let k = 0; k < 2; k++) {
      const b: any = blocks[1];
      if (!b) break;
      const words = normHead((b.runs ?? []).map((r: any) => r.text).join('')).split(/\s+/).filter(Boolean);
      if (words.length && words.length <= 6 && words.every((w: string) => tw.has(w))) blocks.splice(1, 1);
      else break;
    }
  }
  const { body: bodyXml, numbering } = blocksToWord(blocks, {
    size: SIZE,
    font: FONT,
    spacing: 1.4,
    headingStyles: ['Heading1', 'Heading2', 'Heading3'],
  });
  const body = [bodyXml];

  // A4 is 210x297mm in twentieths of a point; US Letter is 8.5x11in. Landscape swaps the two and
  // says so, because Word honours the orient flag over the numbers.
  const letter = options.pageSize === "letter";
  const portraitWidth = letter ? 12240 : 11906;
  const portraitHeight = letter ? 15840 : 16838;
  const landscape = options.orientation === "landscape";
  const pageXml = landscape
    ? `<w:pgSz w:w="${portraitHeight}" w:h="${portraitWidth}" w:orient="landscape"/>`
    : `<w:pgSz w:w="${portraitWidth}" w:h="${portraitHeight}"/>`;
  // A contents page is a field, not a hand-written list: Word fills it from the heading levels when
  // the file opens, so it stays right after an edit. The instruction is the standard TOC switch set.
  const tocXml = options.toc === true
    ? `<w:p><w:pPr><w:bidi/></w:pPr><w:fldSimple w:instr=" TOC \\o &quot;1-3&quot; \\h \\z \\u "><w:r><w:rPr><w:b/><w:sz w:val="24"/></w:rPr><w:t>فهرس المحتويات</w:t></w:r></w:fldSimple></w:p>`
    : '';
  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<w:body>${tocXml}${body.join('')}` +
    `<w:sectPr><w:footerReference w:type="default" r:id="rId4"/>${pageXml}<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/><w:bidi/></w:sectPr>` +
    `</w:body></w:document>`;

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
    (numbering ? `<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>` : '') +
    `<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>` +
    `<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>` +
    `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
    `</Types>`;

  const rels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>` +
    `</Relationships>`;
  const font = `<w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:cs="${FONT}"/>`;
  const sz = SIZE * 2;
  const head = (id: string, name: string, lvl: number, pt: number) =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>` +
    `<w:pPr><w:keepNext/><w:keepLines/><w:bidi/><w:spacing w:before="160" w:after="100"/><w:outlineLvl w:val="${lvl}"/></w:pPr>` +
    `<w:rPr>${font}<w:b/><w:bCs/><w:sz w:val="${pt * 2}"/><w:szCs w:val="${pt * 2}"/></w:rPr></w:style>`;
  const stylesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:styles xmlns:w="${NSW}"><w:docDefaults><w:rPrDefault><w:rPr>${font}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/><w:lang w:val="en-US" w:bidi="ar-SA"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr><w:bidi/><w:spacing w:after="120" w:line="336" w:lineRule="auto"/></w:pPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:bidi/><w:spacing w:after="200"/></w:pPr><w:rPr>${font}<w:b/><w:bCs/><w:sz w:val="40"/><w:szCs w:val="40"/></w:rPr></w:style>` +
    head('Heading1', 'heading 1', 0, 16) + head('Heading2', 'heading 2', 1, 13) + head('Heading3', 'heading 3', 2, 12) +
    `</w:styles>`;
  const footerXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:ftr xmlns:w="${NSW}"><w:p><w:pPr><w:bidi/><w:jc w:val="center"/></w:pPr>` +
    `<w:r><w:rPr>${font}<w:sz w:val="18"/><w:szCs w:val="18"/><w:rtl/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r>` +
    `<w:r><w:rPr>${font}<w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>` +
    `<w:r><w:rPr>${font}<w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr><w:fldChar w:fldCharType="separate"/></w:r>` +
    `<w:r><w:rPr>${font}<w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr><w:t>1</w:t></w:r>` +
    `<w:r><w:rPr>${font}<w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>`;
  const docRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    (numbering ? `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>` : '') +
    `<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>` +
    `<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>` +
    `</Relationships>`;
  const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const coreXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
    `<dc:title>${esc(t0)}</dc:title></cp:coreProperties>`;

  const enc = new TextEncoder();
  return zipStore({
    '[Content_Types].xml': enc.encode(contentTypes),
    '_rels/.rels': enc.encode(rels),
    'word/document.xml': enc.encode(documentXml),
    'word/_rels/document.xml.rels': enc.encode(docRels),
    'word/styles.xml': enc.encode(stylesXml),
    'word/footer1.xml': enc.encode(footerXml),
    // updateFields tells Word to compute the contents field when the file opens; without it the
    // reader sees the placeholder until they right-click and update it.
    'word/settings.xml': enc.encode(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<w:settings xmlns:w="${NSW}"><w:updateFields w:val="${options.toc === true ? "true" : "false"}"/></w:settings>`,
    ),
    ...(numbering ? { 'word/numbering.xml': enc.encode(numbering) } : {}),
    'docProps/core.xml': enc.encode(coreXml),
  });
}

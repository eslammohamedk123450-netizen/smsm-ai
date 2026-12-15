// .docx writer for the documents function, based on research/docx.ts with two additions:
// real Heading 1/2 styles (styles.xml) and an automatic table of contents. The TOC is a Word
// field marked dirty plus w:updateFields, so Word refreshes page numbers on open; the cached
// static entries keep it readable in viewers that never update fields. Section numbers are added
// to the heading text by the caller.
import { zipStore } from '../agent/docx.ts';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface DocxFormat {
  font: string; // Word font name
  size: number;
  spacing: number;
  heading: 'center' | 'right';
  cover?: { top: string[]; bottom: string[] };
}
export interface DocxOptions {
  toc?: boolean;
  tocTitle?: string;
}
export const WORD_FONTS: Record<string, string> = {
  traditional: 'Traditional Arabic',
  simplified: 'Simplified Arabic',
  arial: 'Arial',
  times: 'Times New Roman',
  calibri: 'Calibri',
};

function paragraph(
  text: string,
  size: number,
  bold: boolean,
  f: DocxFormat,
  opts: { center?: boolean; after?: number; before?: number; spacing?: boolean; style?: string; indent?: number } = {}
): string {
  const sz = Math.round(size * 2); // half-points
  const font = `<w:rFonts w:ascii="${esc(f.font)}" w:hAnsi="${esc(f.font)}" w:cs="${esc(f.font)}"/>`;
  const rpr = `<w:rPr>${font}${bold ? '<w:b/><w:bCs/>' : ''}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/><w:rtl/></w:rPr>`;
  const sp =
    `<w:spacing w:before="${opts.before ?? 0}" w:after="${opts.after ?? 120}"` +
    (opts.spacing === false ? '' : ` w:line="${Math.round(240 * f.spacing)}" w:lineRule="auto"`) +
    `/>`;
  const style = opts.style ? `<w:pStyle w:val="${opts.style}"/>` : '';
  const ind = opts.indent ? `<w:ind w:right="${opts.indent}"/>` : '';
  return (
    `<w:p><w:pPr>${style}<w:bidi/>${ind}${sp}<w:jc w:val="${opts.center ? 'center' : 'right'}"/>${rpr}</w:pPr>` +
    `<w:r>${rpr}<w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`
  );
}
const PAGE_BREAK = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';

/** Build a .docx: '# ' and '## ' lines become styled headings, blank lines split paragraphs. */
export function buildDocx(
  title: string,
  content: string,
  f: DocxFormat = { font: 'Traditional Arabic', size: 12, spacing: 1.15, heading: 'right' },
  opts: DocxOptions = {}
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
    body.push(PAGE_BREAK);
  } else if (title.trim()) body.push(paragraph(title.trim(), f.size + 6, true, f, { center: true }));

  const lines = content.split(/\r?\n/);
  if (opts.toc) {
    const heads = lines
      .filter((l) => l.startsWith('# ') || l.startsWith('## '))
      .map((l) => ({ text: l.replace(/^#+\s*/, '').trim(), level: l.startsWith('## ') ? 2 : 1 }))
      .filter((h) => h.text);
    if (heads.length) {
      body.push(paragraph(opts.tocTitle || 'Contents', f.size + 4, true, f, { center: hc, before: 120, after: 240 }));
      // Updatable Word TOC field over Heading1/Heading2; the static entries are its cached result.
      body.push(
        '<w:p><w:pPr><w:bidi/></w:pPr>' +
          '<w:r><w:fldChar w:fldCharType="begin" w:dirty="true"/></w:r>' +
          '<w:r><w:instrText xml:space="preserve"> TOC \\o "1-2" \\h \\z \\u </w:instrText></w:r>' +
          '<w:r><w:fldChar w:fldCharType="separate"/></w:r></w:p>' +
          heads
            .map((h) =>
              paragraph(h.text, f.size, h.level === 1, f, {
                after: 60,
                indent: h.level === 2 ? 360 : 0,
              })
            )
            .join('') +
          '<w:p><w:pPr><w:bidi/></w:pPr><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>'
      );
      body.push(PAGE_BREAK);
    }
  }

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    if (line.startsWith('## '))
      body.push(paragraph(line.slice(3), f.size + 2, true, f, { center: hc, before: 120, style: 'Heading2' }));
    else if (line.startsWith('# '))
      body.push(paragraph(line.slice(2), f.size + 4, true, f, { center: hc, before: 240, style: 'Heading1' }));
    else if (/^[-*•] /.test(line)) body.push(paragraph('• ' + line.slice(2), f.size, false, f));
    else body.push(paragraph(line, f.size, false, f));
  }

  const sz = Math.round(f.size * 2);
  const h1 = Math.round((f.size + 4) * 2);
  const h2 = Math.round((f.size + 2) * 2);
  const font = `<w:rFonts w:ascii="${esc(f.font)}" w:hAnsi="${esc(f.font)}" w:cs="${esc(f.font)}"/>`;
  const stylesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/>` +
    `<w:pPr><w:bidi/><w:jc w:val="right"/></w:pPr><w:rPr>${font}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/><w:rtl/></w:rPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/>` +
    `<w:pPr><w:bidi/><w:keepNext/><w:outlineLvl w:val="0"/></w:pPr><w:rPr>${font}<w:b/><w:bCs/><w:sz w:val="${h1}"/><w:szCs w:val="${h1}"/><w:rtl/></w:rPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/>` +
    `<w:pPr><w:bidi/><w:keepNext/><w:outlineLvl w:val="1"/></w:pPr><w:rPr>${font}<w:b/><w:bCs/><w:sz w:val="${h2}"/><w:szCs w:val="${h2}"/><w:rtl/></w:rPr></w:style>` +
    `</w:styles>`;

  const settingsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:updateFields w:val="true"/></w:settings>`;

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
    `<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>` +
    `</Types>`;

  const rels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
    `</Relationships>`;

  const docRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>` +
    `</Relationships>`;

  const enc = new TextEncoder();
  return zipStore({
    '[Content_Types].xml': enc.encode(contentTypes),
    '_rels/.rels': enc.encode(rels),
    'word/_rels/document.xml.rels': enc.encode(docRels),
    'word/document.xml': enc.encode(documentXml),
    'word/styles.xml': enc.encode(stylesXml),
    'word/settings.xml': enc.encode(settingsXml),
  });
}

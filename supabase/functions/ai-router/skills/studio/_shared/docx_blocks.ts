// Parsed markdown blocks (markdown.ts) to WordprocessingML: real bold/italic runs, heading
// styles, bulleted and numbered lists (numbering.xml) and tables. Right-to-left throughout.
import type { Block, Run } from './markdown.ts';

export const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface BlockOpts {
  font?: string; // run font; omit to inherit from styles
  size: number; // body size in points
  spacing?: number; // line spacing multiple (1.15)
  centerHeadings?: boolean;
  /** style ids for heading levels 1..3 (must exist in styles.xml) */
  headingStyles?: [string, string, string];
}

export interface BlockXml {
  body: string;
  /** numbering.xml part, present only when the body uses lists */
  numbering: string | null;
}

const NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

function runXml(r: Run, o: BlockOpts, size: number, forceBold = false): string {
  const sz = Math.round(size * 2);
  const font = o.font ? `<w:rFonts w:ascii="${esc(o.font)}" w:hAnsi="${esc(o.font)}" w:cs="${esc(o.font)}"/>` : '';
  const b = forceBold || r.bold ? '<w:b/><w:bCs/>' : '';
  const i = r.italic ? '<w:i/><w:iCs/>' : '';
  return (
    `<w:r><w:rPr>${font}${b}${i}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/><w:rtl/></w:rPr>` +
    `<w:t xml:space="preserve">${esc(r.text)}</w:t></w:r>`
  );
}

function para(runs: Run[], o: BlockOpts, size: number, extra: { style?: string; num?: number; center?: boolean; before?: number; after?: number; bold?: boolean; ind?: number } = {}) {
  const sp =
    `<w:spacing w:before="${extra.before ?? 0}" w:after="${extra.after ?? 120}"` +
    ` w:line="${Math.round(240 * (o.spacing ?? 1.15))}" w:lineRule="auto"/>`;
  const style = extra.style ? `<w:pStyle w:val="${extra.style}"/>` : '';
  const num = extra.num ? `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${extra.num}"/></w:numPr>` : '';
  const ind = extra.ind ? `<w:ind w:right="${extra.ind}"/>` : '';
  return (
    `<w:p><w:pPr>${style}${num}<w:bidi/>${sp}${ind}<w:jc w:val="${extra.center ? 'center' : 'left'}"/></w:pPr>` +
    runs.map((r) => runXml(r, o, size, extra.bold)).join('') +
    `</w:p>`
  );
}

function tableXml(header: Run[][] | null, rows: Run[][][], o: BlockOpts): string {
  const cols = Math.max(header?.length ?? 0, ...rows.map((r) => r.length), 1);
  const total = 9026;
  const w = Math.floor(total / cols);
  const border = (n: string) => `<w:${n} w:val="single" w:sz="4" w:space="0" w:color="888888"/>`;
  const cell = (runs: Run[], head: boolean) =>
    `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="E8E8E8"/>' : ''}</w:tcPr>` +
    para(runs.length ? runs : [{ text: '' }], o, o.size, { bold: head, after: 60, before: 60 }) +
    `</w:tc>`;
  const tr = (cells: Run[][], head: boolean) =>
    `<w:tr>${head ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${Array.from({ length: cols }, (_, k) => cell(cells[k] ?? [], head)).join('')}</w:tr>`;
  return (
    `<w:tbl><w:tblPr><w:bidiVisual/><w:tblW w:w="${total}" w:type="dxa"/><w:tblBorders>` +
    ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('') +
    `</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr>` +
    `<w:tblGrid>${Array.from({ length: cols }, () => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>` +
    (header ? tr(header, true) : '') +
    rows.map((r) => tr(r, false)).join('') +
    `</w:tbl><w:p><w:pPr><w:spacing w:after="120"/></w:pPr></w:p>`
  );
}

export function blocksToWord(blocks: Block[], o: BlockOpts): BlockXml {
  const out: string[] = [];
  const hs = o.headingStyles;
  const sizes = [o.size + 4, o.size + 2, o.size + 1];
  const nums: number[] = []; // one numbering instance per numbered list, so each restarts at 1
  let usesBullets = false;
  let prev: Block['t'] | '' = '';
  let current = 0;
  for (const b of blocks) {
    if (b.t === 'blank') {
      prev = 'blank';
      continue;
    }
    if (b.t === 'h') {
      out.push(
        para(b.runs, o, sizes[b.level - 1], {
          style: hs?.[b.level - 1],
          center: o.centerHeadings,
          before: b.level === 1 ? 240 : 120,
          bold: true,
        })
      );
    } else if (b.t === 'ul') {
      usesBullets = true;
      out.push(para(b.runs, o, o.size, { num: 1, after: 60 }));
    } else if (b.t === 'ol') {
      if (prev !== 'ol') {
        nums.push(nums.length + 2);
        current = nums[nums.length - 1];
      }
      out.push(para(b.runs, o, o.size, { num: current, after: 60 }));
    } else if (b.t === 'table') {
      out.push(tableXml(b.header, b.rows, o));
    } else {
      out.push(para(b.runs, o, o.size));
    }
    prev = b.t;
  }
  const lvl = (fmt: string, text: string, font?: string) =>
    `<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/>` +
    `<w:pPr><w:ind w:right="540" w:hanging="360"/></w:pPr>${font ? `<w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:hint="default"/></w:rPr>` : ''}</w:lvl>`;
  const numbering =
    usesBullets || nums.length
      ? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="${NS}">` +
        `<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/>${lvl('bullet', '\u2022', 'Arial')}</w:abstractNum>` +
        `<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="singleLevel"/>${lvl('decimal', '%1.')}</w:abstractNum>` +
        `<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>` +
        nums
          .map((id) => `<w:num w:numId="${id}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`)
          .join('') +
        `</w:numbering>`
      : null;
  return { body: out.join(''), numbering };
}

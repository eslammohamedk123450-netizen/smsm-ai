// Server copy of services/viz/xlsx-writer.js for the agent edge function: builds the same
// .xlsx bytes in Deno so a metered run can upload the file without any browser code.
// Minimal .xlsx writer: no dependency, no network. An .xlsx file is a zip of
// XML parts, so this file holds a tiny "stored" zip plus the SpreadsheetML we need:
// several sheets, bold coloured header row, borders, frozen header, auto-filter,
// column widths, formulas with cached values, and right-to-left sheets for Arabic.

const enc = new TextEncoder();

// ---------- zip (store only) ----------
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(b) {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
export function zip(files, type) {
  const parts = [];
  const central = [];
  let offset = 0;
  const u16 = (v) => [v & 255, (v >>> 8) & 255];
  const u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = enc.encode(f.data);
    const crc = crc32(data);
    const head = new Uint8Array([
      ...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21),
      ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0),
    ]);
    parts.push(head, name, data);
    central.push(
      new Uint8Array([
        ...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21),
        ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...u16(0),
        ...u16(0), ...u16(0), ...u32(0), ...u32(offset),
      ]),
      name
    );
    offset += head.length + name.length + data.length;
  }
  const cdSize = central.reduce((s, p) => s + p.length, 0);
  const end = new Uint8Array([
    ...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length),
    ...u32(cdSize), ...u32(offset), ...u16(0),
  ]);
  return new Blob([...parts, ...central, end], {
    type: type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

// ---------- helpers ----------
const esc = (s) =>
  String(s)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export function colName(i) {
  let s = '';
  for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
}
function colIndex(name) {
  let n = 0;
  for (const ch of name) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
}

export function safeSheetName(name, used) {
  let base = String(name || 'Sheet').replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || 'Sheet';
  let n = base;
  let i = 2;
  while (used.has(n.toLowerCase())) n = base.slice(0, 28) + ' ' + i++;
  used.add(n.toLowerCase());
  return n;
}

// ---------- tiny formula evaluator (for cached values and the on-page preview) ----------
// Supports + - * / ^ ( ) numbers, cell refs, and SUM AVERAGE MIN MAX COUNT ROUND ABS
// over single cells and A1:B9 ranges. Anything else yields null (Excel still calculates it).
export function evaluate(formula, getCell) {
  const src = String(formula).replace(/^=/, '').replace(/\$/g, '');
  const toks = src.match(/[A-Za-z]+\d+:[A-Za-z]+\d+|[A-Za-z]+\d+|[A-Za-z]+(?=\()|\d+\.?\d*|[-+*/^(),]/g);
  if (!toks || toks.join('').length < src.replace(/\s/g, '').length) return null;
  let p = 0;
  const num = (v) => (typeof v === 'number' ? v : v === '' || v == null ? 0 : Number(v));
  function range(r) {
    const [a, b] = r.toUpperCase().split(':');
    const ma = a.match(/([A-Z]+)(\d+)/);
    const mb = b.match(/([A-Z]+)(\d+)/);
    const out = [];
    for (let c = colIndex(ma[1]); c <= colIndex(mb[1]); c++)
      for (let rr = +ma[2]; rr <= +mb[2]; rr++) out.push(getCell(c, rr - 1));
    return out;
  }
  function args() {
    const list = [];
    if (toks[p] === ')') return list;
    for (;;) {
      if (/^[A-Za-z]+\d+:[A-Za-z]+\d+$/.test(toks[p] || '')) list.push(...range(toks[p++]).filter((v) => typeof v === 'number'));
      else list.push(expr());
      if (toks[p] === ',') p++;
      else break;
    }
    return list;
  }
  function atom() {
    const t = toks[p++];
    if (t === undefined) throw 0;
    if (t === '-') return -atom();
    if (t === '+') return atom();
    if (t === '(') {
      const v = expr();
      if (toks[p++] !== ')') throw 0;
      return v;
    }
    if (/^\d/.test(t)) return parseFloat(t);
    if (toks[p] === '(') {
      p++;
      const a = args();
      if (toks[p++] !== ')') throw 0;
      const f = t.toUpperCase();
      if (f === 'SUM') return a.reduce((x, y) => x + y, 0);
      if (f === 'AVERAGE') return a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
      if (f === 'MIN') return a.length ? Math.min(...a) : 0;
      if (f === 'MAX') return a.length ? Math.max(...a) : 0;
      if (f === 'COUNT') return a.length;
      if (f === 'ABS') return Math.abs(a[0]);
      if (f === 'ROUND') return Math.round(a[0] * 10 ** (a[1] || 0)) / 10 ** (a[1] || 0);
      throw 0;
    }
    const m = t.toUpperCase().match(/^([A-Z]+)(\d+)$/);
    if (!m) throw 0;
    const v = getCell(colIndex(m[1]), +m[2] - 1);
    if (typeof v !== 'number' && v !== '' && v != null && isNaN(Number(v))) throw 0;
    return num(v);
  }
  function pow() {
    let v = atom();
    while (toks[p] === '^') { p++; v = v ** atom(); }
    return v;
  }
  function term() {
    let v = pow();
    while (toks[p] === '*' || toks[p] === '/') v = toks[p++] === '*' ? v * pow() : v / pow();
    return v;
  }
  function expr() {
    let v = term();
    while (toks[p] === '+' || toks[p] === '-') v = toks[p++] === '+' ? v + term() : v - term();
    return v;
  }
  try {
    const v = expr();
    return p === toks.length && isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

/**
 * Resolve one sheet into a grid of { v, f } cells where v is the displayed value
 * (number | string) and f the formula text when the cell is a formula.
 */
export function resolveSheet(sheet) {
  const header = (sheet.columns || []).map((c) => (typeof c === 'string' ? c : c.header || ''));
  const rows = (sheet.rows || []).map((r) => (Array.isArray(r) ? r : []));
  const grid = [header.map((h) => ({ v: String(h), head: true })), ...rows.map((r) => r.map((v) => ({ v })))];
  const width = Math.max(header.length, ...rows.map((r) => r.length), 1);
  const cell = (c, r) => grid[r] && grid[r][c];
  const stack = new Set();
  function value(c, r) {
    const x = cell(c, r);
    if (!x) return '';
    if (x.done) return x.v;
    if (typeof x.v === 'string' && /^=/.test(x.v) && !x.head) {
      const key = c + ',' + r;
      if (stack.has(key)) return '';
      stack.add(key);
      x.f = x.v;
      const res = evaluate(x.f, value);
      stack.delete(key);
      x.v = res == null ? '' : res;
      x.calc = res != null;
    } else if (typeof x.v === 'string' && !x.head && /^-?\d+(\.\d+)?$/.test(x.v.trim())) {
      x.v = Number(x.v);
    }
    x.done = true;
    return x.v;
  }
  for (let r = 0; r < grid.length; r++) for (let c = 0; c < width; c++) value(c, r);
  return { grid, width };
}

function autoWidths(sheet, grid, width) {
  const out = [];
  for (let c = 0; c < width; c++) {
    const given = sheet.columns && sheet.columns[c] && Number(sheet.columns[c].width);
    if (given > 0) { out.push(Math.min(80, Math.max(6, given))); continue; }
    let max = 6;
    for (const row of grid) {
      const x = row[c];
      if (!x) continue;
      const t = typeof x.v === 'number' ? String(Math.round(x.v * 100) / 100) : String(x.v);
      let w = 0;
      for (const ch of t) w += ch.charCodeAt(0) > 0x2e7f ? 2 : 1;
      max = Math.max(max, w + 3);
    }
    out.push(Math.min(60, max));
  }
  return out;
}

// styles: 0 default, 1 header, 2 body text, 3 body number
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F4FD8"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFD0D5DD"/></left><right style="thin"><color rgb="FFD0D5DD"/></right><top style="thin"><color rgb="FFD0D5DD"/></top><bottom style="thin"><color rgb="FFD0D5DD"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="4">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="top"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function sheetXml(sheet, rtl) {
  const { grid, width } = resolveSheet(sheet);
  const widths = autoWidths(sheet, grid, width);
  const last = colName(width - 1) + grid.length;
  let x = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${last}"/>
<sheetViews><sheetView workbookViewId="0"${rtl ? ' rightToLeft="1"' : ''}><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/><cols>`;
  widths.forEach((w, i) => (x += `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`));
  x += '</cols><sheetData>';
  grid.forEach((row, r) => {
    x += `<row r="${r + 1}"${r === 0 ? ' ht="24" customHeight="1"' : ''}>`;
    for (let c = 0; c < width; c++) {
      const cell = row[c];
      const ref = colName(c) + (r + 1);
      if (!cell || cell.v === '' || cell.v == null) {
        if (cell && cell.f) x += `<c r="${ref}" s="3"><f>${esc(cell.f.slice(1))}</f></c>`;
        else x += `<c r="${ref}" s="${r === 0 ? 1 : 2}"/>`;
      } else if (typeof cell.v === 'number') {
        x += `<c r="${ref}" s="3">${cell.f ? `<f>${esc(cell.f.slice(1))}</f>` : ''}<v>${cell.v}</v></c>`;
      } else {
        x += `<c r="${ref}" s="${r === 0 ? 1 : 2}" t="inlineStr"><is><t xml:space="preserve">${esc(cell.v)}</t></is></c>`;
      }
    }
    x += '</row>';
  });
  x += `</sheetData><autoFilter ref="A1:${last}"/><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`;
  return x;
}

/** Build the workbook. spec = { title?, rtl?, sheets: [{ name, columns:[{header,width?}|string], rows:[[...]] }] } */
export function buildXlsx(spec) {
  const rtl = !!spec.rtl;
  const used = new Set();
  const sheets = (spec.sheets || []).slice(0, 12).map((s) => ({ ...s, name: safeSheetName(s.name, used) }));
  if (!sheets.length) throw new Error('no_sheets');
  const files = [
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>${sheets
        .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
        .join('')}</Types>`,
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    },
    {
      name: 'docProps/core.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(spec.title || 'Suly Studio')}</dc:title><dc:creator>Suly Studio</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</dcterms:created></cp:coreProperties>`,
    },
    {
      name: 'xl/workbook.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${sheets
        .map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
        .join('')}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
        .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
        .join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    },
    { name: 'xl/styles.xml', data: STYLES },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s, rtl) })),
  ];
  return zip(files);
}

/** The finished file as raw bytes, ready to upload. */
export async function buildXlsxBytes(spec) {
  return new Uint8Array(await buildXlsx(spec).arrayBuffer());
}

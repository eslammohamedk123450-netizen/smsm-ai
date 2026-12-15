// Rich .pptx deck engine: eleven real slide layouts drawn as native shapes, in four
// selectable styles, RTL-first for Arabic. Every slide is a different layout, so a
// deck never looks like one page divided into sections.
// The layout sequence, the content rules and the validator live here too, so the
// planner, the writer and the reviewer all work from one ruleset.
import { zipStore } from '../agent/docx.ts';

export type SlideLayout =
  | 'hero'
  | 'agenda'
  | 'cards'
  | 'stat'
  | 'columns'
  | 'timeline'
  | 'compare'
  | 'quote'
  | 'grid'
  | 'statement'
  | 'closing';

export interface HeroSlide { layout: 'hero'; kicker?: string; title: string; subtitle?: string; meta?: string[] }
export interface AgendaSlide { layout: 'agenda'; title: string; items: { label: string; note?: string }[] }
export interface CardsSlide { layout: 'cards'; title: string; lead?: string; cards: { title: string; body: string }[] }
export interface StatSlide { layout: 'stat'; title?: string; value: string; label: string; body?: string; points?: string[] }
export interface ColumnsSlide { layout: 'columns'; title: string; left: { heading: string; body: string }; right: { heading: string; body: string } }
export interface TimelineSlide { layout: 'timeline'; title: string; steps: { label: string; note: string }[] }
export interface CompareSlide { layout: 'compare'; title: string; leftTitle: string; rightTitle: string; rows: { a: string; b: string }[] }
export interface QuoteSlide { layout: 'quote'; quote: string; author?: string; role?: string }
export interface GridSlide { layout: 'grid'; title: string; items: { title: string; body: string }[] }
/** One point, set large. Added on top of the Studio source: a slide with a single point had no
 *  layout that takes one block of text, so it used to vanish from the deck. */
export interface StatementSlide { layout: 'statement'; kicker?: string; statement: string; note?: string }
export interface ClosingSlide { layout: 'closing'; title: string; body?: string; points?: string[]; contact?: string }

export type DeckSlide =
  | HeroSlide | AgendaSlide | CardsSlide | StatSlide | ColumnsSlide
  | TimelineSlide | CompareSlide | QuoteSlide | GridSlide | StatementSlide | ClosingSlide;

export interface RichDeck { title: string; subtitle?: string; slides: DeckSlide[] }

// ---------------------------------------------------------------- styles

export interface DeckStyle {
  key: string;
  nameAr: string;
  name: string;
  bg: string;
  ink: string;
  muted: string;
  card: string;
  cardLine: string;
  tint: string;
  accents: string[];
  radius: number;
  shadow: boolean;
  badge: 'circle' | 'square' | 'ring';
  darkBg: string;
  darkInk: string;
  darkMuted: string;
}

export const DECK_STYLES: Record<string, DeckStyle> = {
  vivid: {
    key: 'vivid', nameAr: 'فيفيد', name: 'Vivid Cards',
    bg: 'F6F4FF', ink: '1B1B3A', muted: '6B6B8A', card: 'FFFFFF', cardLine: 'E7E2FB',
    tint: 'EDE8FF', accents: ['6D4AFF', 'FF5FA2', '14C8B0', 'FFB547', '3AA0FF'],
    radius: 0.16, shadow: true, badge: 'circle',
    darkBg: '1B1B3A', darkInk: 'FFFFFF', darkMuted: 'C9C6E4',
  },
  editorial: {
    key: 'editorial', nameAr: 'تحريري', name: 'Editorial',
    bg: 'F5EFE3', ink: '1A1A1A', muted: '6E6455', card: 'FBF7EF', cardLine: '1A1A1A',
    tint: 'EADFCB', accents: ['B23A2E', '2E6B4F', 'C08A2E', '1A1A1A', '8A5A44'],
    radius: 0, shadow: false, badge: 'square',
    darkBg: '1A1A1A', darkInk: 'F5EFE3', darkMuted: 'C9BCA6',
  },
  neon: {
    key: 'neon', nameAr: 'نيون', name: 'Neon Night',
    bg: '0B0F1F', ink: 'F5F7FF', muted: '9AA3C7', card: '141A33', cardLine: '22E3FF',
    tint: '1B2242', accents: ['FF3D9A', '22E3FF', 'FFE066', '7C5CFF', '4DFFC0'],
    radius: 0.18, shadow: false, badge: 'ring',
    darkBg: '050813', darkInk: 'F5F7FF', darkMuted: '9AA3C7',
  },
  soft: {
    key: 'soft', nameAr: 'ناعم', name: 'Soft Pastel',
    bg: 'FDF3EC', ink: '3A2B3A', muted: '8A7386', card: 'FFFFFF', cardLine: 'F2E1D6',
    tint: 'FBE6DA', accents: ['E39BB7', '8FA9E8', '7FCBB0', 'F0C48A', 'B48CE0'],
    radius: 0.28, shadow: true, badge: 'circle',
    darkBg: '3B2240', darkInk: 'FFF6F1', darkMuted: 'D9C3CE',
  },
};
export const DECK_STYLE_KEYS = Object.keys(DECK_STYLES);
export const styleOf = (k?: string): DeckStyle => DECK_STYLES[String(k ?? '')] ?? DECK_STYLES.vivid;

// ---------------------------------------------------------------- geometry and primitives

const IN = 914400;
const W = 13.333;
const H = 7.5;
const M = 0.8;
const CW = W - M * 2;
const emu = (v: number) => Math.round(v * IN);
// Set once per deck: every box below is authored in left-to-right coordinates and
// mirrored here when the deck is Arabic, so a layout is written once, not twice.
let MIRROR = false;
let RTL_DECK = true;
const mx = (x: number, w: number) => (MIRROR ? W - x - w : x);

const esc = (s: string) =>
  String(s)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

// One Arabic word with a Latin letter stranded inside it is a model slip
// (ابتkارات): map single flanked letters back to their Arabic twin.
const STRAY_LATIN: Record<string, string> = {
  a: 'ا', b: 'ب', c: 'ك', d: 'د', e: 'ي', f: 'ف', g: 'ج', h: 'ه', i: 'ي', j: 'ج',
  k: 'ك', l: 'ل', m: 'م', n: 'ن', o: 'و', p: 'ب', q: 'ق', r: 'ر', s: 'س', t: 'ت',
  u: 'و', v: 'ف', w: 'و', x: 'ك', y: 'ي', z: 'ز',
};
export const fixMixedScript = (s: string): string =>
  String(s).replace(
    /(?<=[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF])([a-zA-Z])(?=[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF])/g,
    (_, ch: string) => STRAY_LATIN[ch.toLowerCase()] ?? ch
  );
export const hasArabic = (s: string) => /[\u0600-\u06FF\u0750-\u077F]/.test(s);

const FONT = 'Arial';
const fontXml = `<a:latin typeface="${FONT}"/><a:cs typeface="${FONT}"/>`;

export interface Run { text: string; size: number; color: string; bold?: boolean }
export interface Para {
  runs: Run[];
  align?: 'l' | 'r' | 'ctr';
  rtl?: boolean;
  spaceAfter?: number; // pt
  line?: number; // line spacing multiplier
  bullet?: boolean;
  bulletColor?: string;
}

let ids = 2;

function paraXml(p: Para): string {
  const rtl = p.rtl ?? RTL_DECK;
  const algn = p.align ?? (rtl ? 'r' : 'l');
  const spc = p.line ? `<a:lnSpc><a:spcPct val="${Math.round(p.line * 100000)}"/></a:lnSpc>` : '';
  const after = `<a:spcAft><a:spcPts val="${Math.round((p.spaceAfter ?? 0) * 100)}"/></a:spcAft>`;
  const bu = p.bullet
    ? `<a:buClr><a:srgbClr val="${p.bulletColor ?? p.runs[0].color}"/></a:buClr><a:buFont typeface="Arial"/><a:buChar char="&#8226;"/>`
    : '<a:buNone/>';
  const mar = p.bullet ? (rtl ? ' marR="285750" indent="-285750"' : ' marL="285750" indent="-285750"') : ' marL="0" marR="0" indent="0"';
  const runs = p.runs
    .map(
      (r) =>
        `<a:r><a:rPr lang="${rtl ? 'ar-SA' : 'en-US'}" sz="${Math.round(r.size * 100)}" b="${r.bold ? 1 : 0}" dirty="0">` +
        `<a:solidFill><a:srgbClr val="${r.color}"/></a:solidFill>${fontXml}</a:rPr><a:t>${esc(fixMixedScript(r.text))}</a:t></a:r>`
    )
    .join('');
  return `<a:p><a:pPr algn="${algn}" rtl="${rtl ? 1 : 0}"${mar}>${spc}${after}${bu}</a:pPr>${runs}</a:p>`;
}

export function textBox(o: {
  x: number; y: number; w: number; h: number;
  paras: Para[];
  anchor?: 't' | 'ctr' | 'b';
  autofit?: boolean;
  inset?: number;
}): string {
  const id = ids++;
  const ins = o.inset ?? 0;
  const bx = mx(o.x, o.w);
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="text ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr><a:xfrm><a:off x="${emu(bx)}" y="${emu(o.y)}"/><a:ext cx="${emu(o.w)}" cy="${emu(o.h)}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>` +
    `<p:txBody><a:bodyPr wrap="square" lIns="${emu(ins)}" rIns="${emu(ins)}" tIns="${emu(ins)}" bIns="${emu(ins)}" ` +
    `anchor="${o.anchor ?? 't'}"${o.autofit === false ? '' : ''}><a:normAutofit/></a:bodyPr><a:lstStyle/>` +
    `${o.paras.map(paraXml).join('')}</p:txBody></p:sp>`
  );
}

const shadowXml = (on: boolean) =>
  on
    ? '<a:effectLst><a:outerShdw blurRad="127000" dist="38100" dir="5400000" algn="ctr" rotWithShape="0">' +
      '<a:srgbClr val="1B1B3A"><a:alpha val="14000"/></a:srgbClr></a:outerShdw></a:effectLst>'
    : '<a:effectLst/>';

export function shape(o: {
  kind: 'rect' | 'round' | 'oval';
  x: number; y: number; w: number; h: number;
  fill?: string;
  line?: string;
  lineW?: number;
  radius?: number;
  shadow?: boolean;
  alpha?: number; // fill transparency, percent
}): string {
  const id = ids++;
  const geom =
    o.kind === 'oval'
      ? '<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>'
      : o.kind === 'round'
        ? `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${Math.round(
            (Math.min(0.5, (o.radius ?? 0.15) / Math.max(0.01, Math.min(o.w, o.h))) || 0.1) * 100000
          )}"/></a:avLst></a:prstGeom>`
        : '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';
  const bx = mx(o.x, o.w);
  const fill = o.fill
    ? `<a:solidFill><a:srgbClr val="${o.fill}">${o.alpha != null ? `<a:alpha val="${Math.round(o.alpha * 1000)}"/>` : ''}</a:srgbClr></a:solidFill>`
    : '<a:noFill/>';
  const line = o.line
    ? `<a:ln w="${Math.round((o.lineW ?? 1) * 12700)}"><a:solidFill><a:srgbClr val="${o.line}"/></a:solidFill></a:ln>`
    : '<a:ln><a:noFill/></a:ln>';
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="shape ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr><a:xfrm><a:off x="${emu(bx)}" y="${emu(o.y)}"/><a:ext cx="${emu(o.w)}" cy="${emu(o.h)}"/></a:xfrm>` +
    `${geom}${fill}${line}${shadowXml(!!o.shadow)}</p:spPr>` +
    `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`
  );
}

/** A shape with text inside it (cards, pills, badges): one shape, no floating boxes. */
export function panel(o: {
  kind: 'rect' | 'round' | 'oval';
  x: number; y: number; w: number; h: number;
  fill?: string;
  line?: string;
  lineW?: number;
  radius?: number;
  shadow?: boolean;
  alpha?: number;
  paras: Para[];
  anchor?: 't' | 'ctr' | 'b';
  inset?: number;
}): string {
  const id = ids++;
  const ins = o.inset ?? 0;
  const geom =
    o.kind === 'oval'
      ? '<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>'
      : o.kind === 'round'
        ? `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${Math.round(
            (Math.min(0.5, (o.radius ?? 0.15) / Math.max(0.01, Math.min(o.w, o.h))) || 0.1) * 100000
          )}"/></a:avLst></a:prstGeom>`
        : '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';
  const bxp = mx(o.x, o.w);
  const fill = o.fill
    ? `<a:solidFill><a:srgbClr val="${o.fill}">${o.alpha != null ? `<a:alpha val="${Math.round(o.alpha * 1000)}"/>` : ''}</a:srgbClr></a:solidFill>`
    : '<a:noFill/>';
  const line = o.line
    ? `<a:ln w="${Math.round((o.lineW ?? 1) * 12700)}"><a:solidFill><a:srgbClr val="${o.line}"/></a:solidFill></a:ln>`
    : '<a:ln><a:noFill/></a:ln>';
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="panel ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr><a:xfrm><a:off x="${emu(bxp)}" y="${emu(o.y)}"/><a:ext cx="${emu(o.w)}" cy="${emu(o.h)}"/></a:xfrm>` +
    `${geom}${fill}${line}${shadowXml(!!o.shadow)}</p:spPr>` +
    `<p:txBody><a:bodyPr wrap="square" lIns="${emu(ins)}" rIns="${emu(ins)}" tIns="${emu(ins)}" bIns="${emu(ins)}" anchor="${o.anchor ?? 'ctr'}"><a:normAutofit/></a:bodyPr><a:lstStyle/>` +
    `${o.paras.map(paraXml).join('')}</p:txBody></p:sp>`
  );
}

const slideXml = (shapes: string[], bg: string) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">` +
  `<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${bg}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>` +
  `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
  `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>` +
  `${shapes.join('')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;

// ---------------------------------------------------------------- shared chrome

/** Mirror an x for RTL: the same box measured from the right edge. */
// Layouts are authored left-to-right; mx() mirrors every box for RTL. X() stays as a
// readability marker at call sites and is a no-op.
const X = (_rtl: boolean, x: number, _w: number) => x;

/** Shrink a size when the copy runs long, so a full slide never overflows its box. */
const fit = (text: string, base: number, min: number, per = 46) =>
  Math.max(min, Math.round(base - Math.max(0, text.length - per) * 0.11));

function badge(n: number, st: DeckStyle, color: string, x: number, y: number, d: number): string {
  const cx = x;
  if (st.badge === 'square') {
    return panel({
      kind: 'rect', x: cx, y, w: d, h: d, fill: color,
      paras: [{ runs: [{ text: String(n), size: Math.round(d * 34), color: 'FFFFFF', bold: true }], align: 'ctr' }],
      anchor: 'ctr',
    });
  }
  if (st.badge === 'ring') {
    return (
      shape({ kind: 'oval', x: cx, y, w: d, h: d, fill: st.card, line: color, lineW: 1.5 }) +
      textBox({
        x: cx, y: y - 0.01, w: d, h: d,
        paras: [{ runs: [{ text: String(n), size: Math.round(d * 32), color, bold: true }], align: 'ctr' }],
        anchor: 'ctr',
      })
    );
  }
  return panel({
    kind: 'oval', x: cx, y, w: d, h: d, fill: color,
    paras: [{ runs: [{ text: String(n), size: Math.round(d * 34), color: 'FFFFFF', bold: true }], align: 'ctr' }],
    anchor: 'ctr',
  });
}

function footer(o: { st: DeckStyle; rtl: boolean; n: number; total: number; brand: string }): string[] {
  const { st, rtl } = o;
  return [
    textBox({
      x: M, y: H - 0.52, w: 6, h: 0.26,
      paras: [{ runs: [{ text: o.brand, size: 9, color: st.muted }], align: rtl ? 'r' : 'l', rtl: false }],
    }),
    textBox({
      x: W - M - 1.4, y: H - 0.52, w: 1.4, h: 0.26,
      paras: [{ runs: [{ text: `${o.n} / ${o.total}`, size: 9, color: st.muted }], align: rtl ? 'l' : 'r', rtl: false }],
    }),
  ];
}

// ---------------------------------------------------------------- layouts

function heroSlide(s: HeroSlide, st: DeckStyle, rtl: boolean): string[] {
  const acc = st.accents[0];
  // No floating shapes on the cover: an unlabelled pill and dot read as an empty logo slot.
  const out: string[] = [];
  if (s.kicker)
    out.push(
      textBox({
        x: M, y: 1.28, w: CW * 0.8, h: 0.3,
        paras: [{ runs: [{ text: s.kicker, size: 12, color: acc, bold: true }] }],
      })
    );
  out.push(
    textBox({
      x: M, y: 1.62, w: CW * 0.86, h: 2.15,
      paras: [{ runs: [{ text: s.title, size: fit(s.title, 46, 28, 34), color: st.ink, bold: true }], line: 0.98 }],
      anchor: 'b',
    }),
    shape({ kind: 'rect', x: X(rtl, M, 1.0), y: 3.92, w: 1.0, h: 0.06, fill: acc })
  );
  if (s.subtitle)
    out.push(
      textBox({
        x: M, y: 4.2, w: CW * 0.72, h: 1.05,
        paras: [{ runs: [{ text: s.subtitle, size: 17, color: st.muted }], line: 1.4 }],
      })
    );
  const meta = (s.meta ?? []).filter(Boolean).slice(0, 3);
  if (meta.length) {
    const step = (CW * 0.88) / meta.length;
    meta.forEach((m, i) => {
      const w = step - 0.3;
      out.push(
        textBox({
          x: X(rtl, M + i * step, w), y: 6.15, w, h: 0.34,
          paras: [{ runs: [{ text: m, size: 11, color: st.muted, bold: true }] }],
        })
      );
      if (i < meta.length - 1)
        out.push(shape({ kind: 'rect', x: X(rtl, M + (i + 1) * step - 0.22, 0.02), y: 6.2, w: 0.02, h: 0.22, fill: st.cardLine }));
    });
  }
  return out;
}

function agendaSlide(s: AgendaSlide, st: DeckStyle, rtl: boolean, ar: boolean): string[] {
  const acc = st.accents[0];
  const items = s.items.slice(0, 6);
  const twoCol = items.length > 4;
  const perCol = twoCol ? Math.ceil(items.length / 2) : items.length;
  const colW = twoCol ? (CW - 0.8) / 2 : CW;
  const rowH = twoCol ? 1.08 : 0.98;
  const out: string[] = [
    textBox({ x: M, y: 0.4, w: CW, h: 0.26, paras: [{ runs: [{ text: ar ? 'المحتوى' : 'Agenda', size: 11, color: acc, bold: true }] }] }),
    textBox({ x: M, y: 0.82, w: CW, h: 0.9, paras: [{ runs: [{ text: s.title, size: fit(s.title, 28, 20, 26), color: st.ink, bold: true }] }] }),
    shape({ kind: 'rect', x: X(rtl, M, 0.7), y: 1.78, w: 0.7, h: 0.055, fill: acc }),
  ];
  items.forEach((it, i) => {
    const col = twoCol ? Math.floor(i / perCol) : 0;
    const row = twoCol ? i % perCol : i;
    const x = X(rtl, M + col * (colW + 0.8), colW);
    const y = 2.25 + row * rowH;
    out.push(badge(i + 1, st, st.accents[i % st.accents.length], x, y + 0.04, 0.5));
    const tx = x + 0.74;
    const tw = colW - 0.74;
    out.push(
      textBox({ x: tx, y, w: tw, h: 0.42, paras: [{ runs: [{ text: it.label, size: 15, color: st.ink, bold: true }] }] })
    );
    if (it.note)
      out.push(
        textBox({ x: tx, y: y + 0.44, w: tw, h: 0.52, paras: [{ runs: [{ text: it.note, size: 11, color: st.muted }], line: 1.25 }] })
      );
  });
  return out;
}

function cardsSlide(s: CardsSlide, st: DeckStyle, rtl: boolean, ar: boolean): string[] {
  const acc = st.accents[0];
  const out: string[] = [
    textBox({ x: M, y: 0.4, w: CW, h: 0.26, paras: [{ runs: [{ text: ar ? 'محور' : 'Focus', size: 11, color: acc, bold: true }] }] }),
    textBox({ x: M, y: 0.82, w: CW * 0.92, h: 0.9, paras: [{ runs: [{ text: s.title, size: fit(s.title, 28, 20, 26), color: st.ink, bold: true }] }] }),
    shape({ kind: 'rect', x: X(rtl, M, 0.7), y: 1.78, w: 0.7, h: 0.055, fill: acc }),
  ];
  if (s.lead)
    out.push(textBox({ x: M, y: 1.98, w: CW * 0.78, h: 0.45, paras: [{ runs: [{ text: s.lead, size: 12.5, color: st.muted }], line: 1.3 }] }));
  const cards = s.cards.slice(0, 3);
  const gap = 0.34;
  const w = (CW - gap * (cards.length - 1)) / cards.length;
  const y = 2.65;
  const h = 3.55;
  cards.forEach((c, i) => {
    const x = X(rtl, M + i * (w + gap), w);
    const accent = st.accents[i % st.accents.length];
    out.push(
      shape({ kind: 'round', x, y, w, h, radius: st.radius, fill: st.card, line: st.cardLine, lineW: 1, shadow: st.shadow }),
      shape({ kind: 'rect', x: x + 0.34, y: y + 0.38, w: 0.55, h: 0.065, fill: accent }),
      textBox({
        x: x + 0.34, y: y + 0.58, w: w - 0.68, h: 0.8,
        paras: [{ runs: [{ text: c.title, size: fit(c.title, 17, 13, 22), color: st.ink, bold: true }], line: 1.15 }],
      }),
      textBox({
        x: x + 0.34, y: y + 1.5, w: w - 0.68, h: h - 1.8,
        paras: [{ runs: [{ text: c.body, size: fit(c.body, 12.5, 10, 120), color: st.muted }], line: 1.45 }],
      })
    );
  });
  return out;
}

function statSlide(s: StatSlide, st: DeckStyle, rtl: boolean): string[] {
  const acc = st.accents[0];
  const out: string[] = [];
  if (s.title)
    out.push(textBox({ x: M, y: 0.4, w: CW, h: 0.26, paras: [{ runs: [{ text: s.title, size: 11, color: acc, bold: true }] }] }));
  out.push(
    shape({ kind: 'round', x: X(rtl, M, 5.9), y: 1.55, w: 5.9, h: 2.6, radius: Math.min(0.2, st.radius || 0.06), fill: st.tint, shadow: st.shadow }),
    textBox({
      x: M + 0.4, y: 1.7, w: 5.1, h: 1.55,
      paras: [{ runs: [{ text: s.value, size: fit(s.value, 84, 46, 4), color: acc, bold: true }], align: rtl ? 'r' : 'l', rtl: false }],
      anchor: 'ctr',
    }),
    textBox({
      x: M, y: 4.35, w: 5.9, h: 1.0,
      paras: [{ runs: [{ text: s.label, size: 15, color: st.ink, bold: true }], line: 1.25 }],
    }),
    shape({ kind: 'rect', x: X(rtl, 6.95, 0.02), y: 1.6, w: 0.02, h: 3.9, fill: st.cardLine })
  );
  if (s.body)
    out.push(
      textBox({
        x: X(rtl, 7.35, 5.2), y: 1.6, w: 5.2, h: 1.55,
        paras: [{ runs: [{ text: s.body, size: fit(s.body, 13, 10.5, 150), color: st.ink }], line: 1.5 }],
      })
    );
  const pts = (s.points ?? []).slice(0, 3);
  pts.forEach((p, i) => {
    const y = 3.25 + i * 0.88;
    out.push(
      shape({ kind: 'oval', x: X(rtl, 7.35, 0.14), y: y + 0.09, w: 0.14, h: 0.14, fill: st.accents[(i + 1) % st.accents.length] }),
      textBox({ x: X(rtl, 7.7, 4.85), y, w: 4.85, h: 0.85, paras: [{ runs: [{ text: p, size: 12, color: st.muted }], line: 1.35 }] })
    );
  });
  return out;
}

function columnsSlide(s: ColumnsSlide, st: DeckStyle, rtl: boolean, ar: boolean): string[] {
  const acc = st.accents[0];
  const out: string[] = [
    textBox({ x: M, y: 0.4, w: CW, h: 0.26, paras: [{ runs: [{ text: ar ? 'جنباً إلى جنب' : 'Side by side', size: 11, color: acc, bold: true }] }] }),
    textBox({ x: M, y: 0.82, w: CW * 0.92, h: 0.9, paras: [{ runs: [{ text: s.title, size: fit(s.title, 28, 20, 26), color: st.ink, bold: true }] }] }),
    shape({ kind: 'rect', x: X(rtl, M, 0.7), y: 1.78, w: 0.7, h: 0.055, fill: acc }),
  ];
  const gap = 0.55;
  const w = (CW - gap) / 2;
  const y = 2.05;
  const h = 3.3;
  [s.left, s.right].forEach((col, i) => {
    const x = X(rtl, M + i * (w + gap), w);
    const accent = st.accents[i % st.accents.length];
    out.push(
      shape({ kind: 'round', x, y, w, h, radius: st.radius, fill: st.card, line: st.cardLine, lineW: 1, shadow: st.shadow }),
      shape({ kind: 'rect', x: x + 0.4, y: y + 0.42, w: 0.5, h: 0.06, fill: accent }),
      textBox({
        x: x + 0.4, y: y + 0.6, w: w - 0.8, h: 0.72,
        paras: [{ runs: [{ text: col.heading, size: fit(col.heading, 17, 13, 24), color: st.ink, bold: true }], line: 1.15 }],
      }),
      textBox({
        x: x + 0.4, y: y + 1.4, w: w - 0.8, h: h - 1.7,
        paras: [{ runs: [{ text: col.body, size: fit(col.body, 13, 10.5, 170), color: st.muted }], line: 1.5 }],
      })
    );
  });
  return out;
}

function timelineSlide(s: TimelineSlide, st: DeckStyle, rtl: boolean, ar: boolean): string[] {
  const acc = st.accents[0];
  const steps = s.steps.slice(0, 4);
  const out: string[] = [
    textBox({ x: M, y: 0.4, w: CW, h: 0.26, paras: [{ runs: [{ text: ar ? 'المراحل' : 'Stages', size: 11, color: acc, bold: true }] }] }),
    textBox({ x: M, y: 0.82, w: CW * 0.92, h: 0.9, paras: [{ runs: [{ text: s.title, size: fit(s.title, 28, 20, 26), color: st.ink, bold: true }] }] }),
    shape({ kind: 'rect', x: X(rtl, M, 0.7), y: 1.78, w: 0.7, h: 0.055, fill: acc }),
  ];
  const n = steps.length;
  const laneStart = M + 0.95;
  const laneW = CW - 1.9;
  const stepW = n > 1 ? laneW / (n - 1) : laneW;
  // Centre the stage band in the space under the header, and give a short timeline the room it
  // would otherwise leave as a blank bottom half.
  const areaTop = 2.4;
  const areaBottom = 6.85;
  const labelH = 0.62;
  const noteH = n <= 3 ? 1.7 : 1.5;
  const blockH = 0.62 + labelH + noteH;
  const lineY = areaTop + Math.max(0, (areaBottom - areaTop - blockH) / 2) + 0.31;
  const x0 = rtl ? W - laneStart : laneStart;
  out.push(shape({ kind: 'rect', x: laneStart, y: lineY, w: laneW, h: 0.035, fill: st.cardLine }));
  const boxW = Math.min(stepW - 0.15, 2.5);
  steps.forEach((step, i) => {
    const cx = x0 + (rtl ? -i : i) * stepW;
    const accent = st.accents[i % st.accents.length];
    const bw = 0.6;
    const bx = Math.min(Math.max(cx - boxW / 2, M), W - M - boxW);
    out.push(
      badge(i + 1, st, accent, cx - bw / 2, lineY - bw / 2 + 0.017, bw),
      textBox({
        x: bx, y: lineY + 0.63, w: boxW, h: 0.55,
        paras: [{ runs: [{ text: step.label, size: fit(step.label, 14, 9.5, 18), color: st.ink, bold: true }], align: 'ctr' }],
      }),
      textBox({
        x: bx, y: lineY + 1.24, w: boxW, h: noteH,
        paras: [{ runs: [{ text: step.note, size: fit(step.note, n <= 3 ? 13 : 11.5, 8.5, 70), color: st.muted }], align: 'ctr', line: 1.5 }],
      })
    );
  });
  return out;
}

function compareSlide(s: CompareSlide, st: DeckStyle, rtl: boolean, ar: boolean): string[] {
  const acc = st.accents[0];
  const out: string[] = [
    textBox({ x: M, y: 0.4, w: CW, h: 0.26, paras: [{ runs: [{ text: ar ? 'مقارنة' : 'Comparison', size: 11, color: acc, bold: true }] }] }),
    textBox({ x: M, y: 0.82, w: CW * 0.92, h: 0.9, paras: [{ runs: [{ text: s.title, size: fit(s.title, 28, 20, 26), color: st.ink, bold: true }] }] }),
    shape({ kind: 'rect', x: X(rtl, M, 0.7), y: 1.78, w: 0.7, h: 0.055, fill: acc }),
  ];
  const gap = 0.5;
  const colW = (CW - gap) / 2;
  const headY = 2.05;
  [s.leftTitle, s.rightTitle].forEach((t, i) => {
    const x = X(rtl, M + i * (colW + gap), colW);
    out.push(
      panel({
        kind: 'round', x, y: headY, w: colW, h: 0.62, radius: Math.min(0.14, st.radius || 0.06),
        fill: i === 0 ? st.tint : st.card, line: st.cardLine, lineW: 1,
        paras: [{ runs: [{ text: t, size: fit(t, 14.5, 11, 26), color: st.ink, bold: true }], align: 'ctr' }],
        anchor: 'ctr', inset: 0.12,
      })
    );
  });
  const rows = s.rows.slice(0, 3);
  const rowH = 1.15;
  const bodyTop = headY + 0.9;
  out.push(shape({ kind: 'rect', x: X(rtl, M + colW + gap / 2 - 0.006, 0.012), y: bodyTop + 0.1, w: 0.012, h: rowH * rows.length - 0.2, fill: st.cardLine }));
  rows.forEach((r, i) => {
    const y = bodyTop + i * rowH;
    out.push(shape({ kind: 'rect', x: M, y, w: CW, h: 0.012, fill: st.cardLine }));
    out.push(
      textBox({
        x: X(rtl, M + 0.1, colW - 0.2), y: y + 0.18, w: colW - 0.2, h: rowH - 0.3,
        paras: [{ runs: [{ text: r.a, size: fit(r.a, 12.5, 10, 110), color: st.ink }], line: 1.4 }],
      }),
      textBox({
        x: X(rtl, M + colW + gap + 0.1, colW - 0.2), y: y + 0.18, w: colW - 0.2, h: rowH - 0.3,
        paras: [{ runs: [{ text: r.b, size: fit(r.b, 12.5, 10, 110), color: st.ink }], line: 1.4 }],
      })
    );
  });
  return out;
}

function quoteSlide(s: QuoteSlide, st: DeckStyle, rtl: boolean): string[] {
  const acc = st.accents[1] ?? st.accents[0];
  const out: string[] = [
    shape({ kind: 'rect', x: X(rtl, M, 0.055), y: 1.35, w: 0.055, h: 3.85, fill: acc }),
    textBox({
      x: M + 0.42, y: 0.72, w: 1.4, h: 1.2,
      paras: [{ runs: [{ text: '”', size: 104, color: st.accents[0], bold: true }], align: 'l', rtl: false }],
    }),
    textBox({
      x: X(rtl, M + 0.45, CW * 0.8), y: 2.05, w: CW * 0.8, h: 2.2,
      paras: [{ runs: [{ text: s.quote, size: fit(s.quote, 27, 16, 90), color: st.ink, bold: true }], line: 1.35 }],
    }),
    shape({ kind: 'rect', x: X(rtl, M + 0.45, 0.85), y: 4.55, w: 0.85, h: 0.05, fill: acc }),
  ];
  if (s.author)
    out.push(
      textBox({ x: X(rtl, M + 0.45, CW * 0.8), y: 4.8, w: CW * 0.8, h: 0.4, paras: [{ runs: [{ text: s.author, size: 13.5, color: st.ink, bold: true }] }] })
    );
  if (s.role)
    out.push(
      textBox({ x: X(rtl, M + 0.45, CW * 0.8), y: 5.2, w: CW * 0.8, h: 0.4, paras: [{ runs: [{ text: s.role, size: 11, color: st.muted }] }] })
    );
  return out;
}

/**
 * One point, filling the frame: a kicker at the top, the point set as large as the line allows,
 * and the accent rule under it. This is what a slide with a single point gets, instead of a grid
 * box that would look like a card that failed to load.
 */
function statementSlide(s: StatementSlide, st: DeckStyle, rtl: boolean): string[] {
  const acc = st.accents[0];
  const out: string[] = [];
  if (s.kicker)
    out.push(
      textBox({ x: M, y: 0.4, w: CW, h: 0.3, paras: [{ runs: [{ text: s.kicker, size: 11, color: acc, bold: true }] }] })
    );
  // The type sits on the rule, not floating above it: the box is anchored at its bottom, so one
  // line and two lines both end the same distance above the accent rule.
  out.push(
    textBox({
      x: M, y: 1.45, w: CW * 0.92, h: 3.15,
      paras: [{ runs: [{ text: s.statement, size: fit(s.statement, 40, 24, 70), color: st.ink, bold: true }], line: 1.3 }],
      anchor: 'b',
    }),
    shape({ kind: 'rect', x: X(rtl, M, 1.35), y: 4.95, w: 1.35, h: 0.06, fill: acc })
  );
  if (s.note)
    out.push(
      textBox({
        x: M, y: 5.15, w: CW * 0.8, h: 0.85,
        paras: [{ runs: [{ text: s.note, size: 14, color: st.muted }], line: 1.35 }],
      })
    );
  return out;
}

function gridSlide(s: GridSlide, st: DeckStyle, rtl: boolean, ar: boolean): string[] {
  const acc = st.accents[0];
  const out: string[] = [
    textBox({ x: M, y: 0.4, w: CW, h: 0.26, paras: [{ runs: [{ text: ar ? 'تفاصيل' : 'Details', size: 11, color: acc, bold: true }] }] }),
    textBox({ x: M, y: 0.82, w: CW * 0.92, h: 0.9, paras: [{ runs: [{ text: s.title, size: fit(s.title, 28, 20, 26), color: st.ink, bold: true }] }] }),
    shape({ kind: 'rect', x: X(rtl, M, 0.7), y: 1.78, w: 0.7, h: 0.055, fill: acc }),
  ];
  const items = s.items.slice(0, 4);
  const gap = 0.38;
  const w = (CW - gap) / 2;
  const h = 1.72;
  items.forEach((it, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = X(rtl, M + col * (w + gap), w);
    const y = 2.2 + row * (h + gap);
    const accent = st.accents[i % st.accents.length];
    out.push(
      shape({ kind: 'round', x, y, w, h, radius: st.radius, fill: st.card, line: st.cardLine, lineW: 1, shadow: st.shadow }),
      badge(i + 1, st, accent, x + 0.28, y + 0.28, 0.42),
      textBox({
        x: x + 0.28, y: y + 0.72, w: w - 0.56, h: 0.42,
        paras: [{ runs: [{ text: it.title, size: fit(it.title, 15, 12, 26), color: st.ink, bold: true }] }],
      }),
      textBox({
        x: x + 0.28, y: y + 1.12, w: w - 0.56, h: 0.55,
        paras: [{ runs: [{ text: it.body, size: fit(it.body, 11, 9, 80), color: st.muted }], line: 1.35 }],
      })
    );
  });
  return out;
}

function closingSlide(s: ClosingSlide, st: DeckStyle, rtl: boolean): string[] {
  const acc = st.accents[1] ?? st.accents[0];
  const out: string[] = [
    shape({ kind: 'rect', x: 0, y: 0, w: W, h: H, fill: st.darkBg }),
    shape({ kind: 'rect', x: X(rtl, M, 0.9), y: 1.55, w: 0.9, h: 0.06, fill: acc }),
    textBox({
      x: M, y: 1.9, w: CW * 0.86, h: 1.7,
      paras: [{ runs: [{ text: s.title, size: fit(s.title, 38, 24, 34), color: st.darkInk, bold: true }], line: 1.1 }],
    }),
  ];
  if (s.body)
    out.push(
      textBox({ x: M, y: 3.6, w: CW * 0.72, h: 1.05, paras: [{ runs: [{ text: s.body, size: 15, color: st.darkMuted }], line: 1.45 }] })
    );
  const pts = (s.points ?? []).slice(0, 3);
  if (pts.length) {
    const gap = 0.3;
    const w = (CW - gap * (pts.length - 1)) / pts.length;
    pts.forEach((p, i) => {
      const x = X(rtl, M + i * (w + gap), w);
      out.push(
        panel({
          kind: 'round', x, y: 4.95, w, h: 0.95, radius: Math.min(0.14, st.radius || 0.06),
          fill: acc, alpha: 16, line: acc, lineW: 1,
          paras: [{ runs: [{ text: p, size: fit(p, 12, 10, 40), color: st.darkInk, bold: true }], align: 'ctr' }],
          anchor: 'ctr', inset: 0.1,
        })
      );
    });
  }
  if (s.contact)
    out.push(
      textBox({ x: M, y: 6.35, w: CW, h: 0.4, paras: [{ runs: [{ text: s.contact, size: 12, color: st.darkMuted, bold: true }] }] })
    );
  return out;
}

// ---------------------------------------------------------------- assembly

function renderSlide(s: DeckSlide, st: DeckStyle, rtl: boolean, ar: boolean): string {
  switch (s.layout) {
    case 'hero': return slideXml(heroSlide(s, st, rtl), st.bg);
    case 'agenda': return slideXml(agendaSlide(s, st, rtl, ar), st.bg);
    case 'cards': return slideXml(cardsSlide(s, st, rtl, ar), st.bg);
    case 'stat': return slideXml(statSlide(s, st, rtl), st.bg);
    case 'columns': return slideXml(columnsSlide(s, st, rtl, ar), st.bg);
    case 'timeline': return slideXml(timelineSlide(s, st, rtl, ar), st.bg);
    case 'compare': return slideXml(compareSlide(s, st, rtl, ar), st.bg);
    case 'quote': return slideXml(quoteSlide(s, st, rtl), st.bg);
    case 'grid': return slideXml(gridSlide(s, st, rtl, ar), st.bg);
    case 'statement': return slideXml(statementSlide(s, st, rtl), st.bg);
    case 'closing': return slideXml(closingSlide(s, st, rtl), st.darkBg);
    default: return slideXml([], st.bg);
  }
}

/** Build the .pptx bytes. `style` picks one of the four looks, `rtl` mirrors every layout. */
export function buildRichPptx(
  deck: RichDeck,
  opts: { rtl: boolean; style?: string; brand?: string }
): Uint8Array {
  const st = styleOf(opts.style);
  const rtl = !!opts.rtl;
  MIRROR = rtl;
  RTL_DECK = rtl;
  const ar = rtl || deck.slides.some((s) => hasArabic(JSON.stringify(s)));
  const brand = opts.brand ?? 'Suly Studio';
  // A deck whose file holds fewer slides than its plan is a counting bug, not a layout bug: fail
  // loudly here instead of shipping a short deck that still reports the planned count.
  const bad = deck.slides.findIndex((s) => !s || !s.layout);
  if (bad !== -1) throw new Error(`deck_slide_invalid:${bad}`);
  const total = deck.slides.length;
  const enc = new TextEncoder();
  const body = deck.slides.map((s, i) => {
    ids = 2;
    const shapes = renderSlide(s, st, rtl, ar);
    // Footer is drawn on content slides only; the hero and the closing carry their own ground.
    const withChrome =
      s.layout === 'hero' || s.layout === 'closing'
        ? shapes
        : shapes.replace(
            '</p:spTree>',
            `${footer({ st, rtl, n: i + 1, total, brand }).join('')}</p:spTree>`
          );
    return withChrome;
  });

  const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const NS =
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
  const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const files: Record<string, Uint8Array> = {};
  const put = (name: string, xml: string) => (files[name] = enc.encode(xml));
  const n = body.length;

  put(
    '[Content_Types].xml',
    `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
      '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>' +
      '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>' +
      '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' +
      '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
      Array.from({ length: n }, (_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('') +
      '</Types>'
  );
  put(
    '_rels/.rels',
    `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/>` +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
      '</Relationships>'
  );
  put(
    'docProps/core.xml',
    `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
      `<dc:title>${esc(deck.title)}</dc:title><dc:creator>${esc(brand)}</dc:creator></cp:coreProperties>`
  );
  put(
    'ppt/presentation.xml',
    `${XML}<p:presentation ${NS} rtl="${rtl ? 1 : 0}" saveSubsetFonts="1">` +
      '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>' +
      `<p:sldIdLst>${body.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join('')}</p:sldIdLst>` +
      `<p:sldSz cx="${emu(W)}" cy="${emu(H)}"/><p:notesSz cx="6858000" cy="9144000"/>` +
      '<p:defaultTextStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr></p:defaultTextStyle></p:presentation>'
  );
  put(
    'ppt/_rels/presentation.xml.rels',
    `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="${REL}/slideMaster" Target="slideMasters/slideMaster1.xml"/>` +
      body.map((_, i) => `<Relationship Id="rId${i + 2}" Type="${REL}/slide" Target="slides/slide${i + 1}.xml"/>`).join('') +
      `<Relationship Id="rId${n + 2}" Type="${REL}/theme" Target="theme/theme1.xml"/>` +
      '</Relationships>'
  );
  const emptyTree =
    '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
    '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree>';
  put(
    'ppt/slideMasters/slideMaster1.xml',
    `${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${st.bg}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>${emptyTree}</p:cSld>` +
      '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
      '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>' +
      '<p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="3200"/></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="2400"/></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>'
  );
  put(
    'ppt/slideMasters/_rels/slideMaster1.xml.rels',
    `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>` +
      `<Relationship Id="rId2" Type="${REL}/theme" Target="../theme/theme1.xml"/></Relationships>`
  );
  put(
    'ppt/slideLayouts/slideLayout1.xml',
    `${XML}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank">${emptyTree}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`
  );
  put(
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
    `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="${REL}/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`
  );
  const clr = (name: string, v: string) => `<a:${name}><a:srgbClr val="${v}"/></a:${name}>`;
  put(
    'ppt/theme/theme1.xml',
    `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Suly"><a:themeElements>` +
      `<a:clrScheme name="Suly">${clr('dk1', st.ink)}${clr('lt1', 'FFFFFF')}${clr('dk2', st.ink)}${clr('lt2', st.tint)}` +
      `${clr('accent1', st.accents[0])}${clr('accent2', st.accents[1] ?? st.accents[0])}${clr('accent3', st.accents[2] ?? st.accents[0])}${clr('accent4', st.accents[3] ?? st.accents[0])}${clr('accent5', st.accents[4] ?? st.accents[0])}${clr('accent6', st.ink)}` +
      `${clr('hlink', st.accents[0])}${clr('folHlink', st.accents[0])}</a:clrScheme>` +
      `<a:fontScheme name="Suly"><a:majorFont><a:latin typeface="${FONT}"/><a:ea typeface=""/><a:cs typeface="${FONT}"/></a:majorFont>` +
      `<a:minorFont><a:latin typeface="${FONT}"/><a:ea typeface=""/><a:cs typeface="${FONT}"/></a:minorFont></a:fontScheme>` +
      '<a:fmtScheme name="Suly"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>' +
      '<a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="28575"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>' +
      '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>' +
      '<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst>' +
      '</a:fmtScheme></a:themeElements></a:theme>'
  );
  body.forEach((xml, i) => {
    put(`ppt/slides/slide${i + 1}.xml`, xml);
    put(
      `ppt/slides/_rels/slide${i + 1}.xml.rels`,
      `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>`
    );
  });
  return zipStore(files);
}

/**
 * Read the slide count back from the .pptx bytes that will actually be delivered, by counting the
 * `<p:sldId>` entries in the package's ppt/presentation.xml. Every number a reply states about a
 * deck comes from here, never from the plan: the plan says how many slides to write, the file says
 * how many exist, and the two are not the same number (the builder adds the title slide).
 * Returns null when the package cannot be read, so the caller drops the number instead of guessing.
 */
export function countSlidesInPptx(bytes: Uint8Array): number | null {
  const u16 = (o: number) => bytes[o] | (bytes[o + 1] << 8);
  const u32 = (o: number) =>
    (bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24)) >>> 0;
  const dec = new TextDecoder();
  let off = 0;
  while (off + 30 <= bytes.length && u32(off) === 0x04034b50) {
    const method = u16(off + 8);
    const size = u32(off + 18);
    const nameLen = u16(off + 26);
    const extraLen = u16(off + 28);
    const name = dec.decode(bytes.subarray(off + 30, off + 30 + nameLen));
    const start = off + 30 + nameLen + extraLen;
    if (name === 'ppt/presentation.xml') {
      // zipStore writes stored entries (method 0). A compressed package is one this reader cannot
      // open honestly, so it says so instead of returning a count nobody read.
      if (method !== 0) return null;
      const xml = dec.decode(bytes.subarray(start, start + size));
      const n = (xml.match(/<p:sldId\s/g) ?? []).length;
      return n || null;
    }
    off = start + size;
  }
  return null;
}

// ---------------------------------------------------------------- the content ruleset

/** Layout sequence and the copy floor for each slide. One place, used by the
 *  planner prompt, the writer prompt and the reviewer's mechanical checks. */
export const DECK_PLAN: Record<string, { slides: number; body: number }> = {
  short: { slides: 6, body: 4 },
  standard: { slides: 10, body: 8 },
  long: { slides: 14, body: 12 },
};

export const BODY_LAYOUTS: SlideLayout[] = ['cards', 'stat', 'columns', 'timeline', 'compare', 'quote', 'grid'];

/** Minimum words of real content on each slide type. A slide under its floor is thin. */
export const MIN_WORDS: Record<SlideLayout, number> = {
  hero: 6, agenda: 26, cards: 52, stat: 34, columns: 62, timeline: 44, compare: 46, quote: 22, grid: 50, statement: 4, closing: 14,
};

/** Character budgets that keep every box inside its frame at the sizes above. */
export const LIMITS = {
  kicker: 44,
  title: 68,
  lead: 90,
  cardTitle: 46,
  cardBody: 260,
  agendaLabel: 58,
  agendaNote: 110,
  stepLabel: 34,
  stepNote: 120,
  compareCell: 190,
  gridTitle: 46,
  gridBody: 150,
  quote: 260,
  statValue: 9,
  statLabel: 60,
  columnBody: 520,
  point: 120,
  closingBody: 180,
};

const words = (s: string) => String(s ?? '').trim().split(/\s+/).filter(Boolean).length;

export function deckWords(deck: RichDeck): number {
  return deck.slides.reduce((n, s) => n + words(JSON.stringify(s).replace(/"[a-z]+":/g, ' ')), 0);
}

/** Slide text as plain words, for the reviewer digest. */
export function slideText(s: DeckSlide): string {
  switch (s.layout) {
    case 'hero': return [s.kicker, s.title, s.subtitle, ...(s.meta ?? [])].filter(Boolean).join(' · ');
    case 'agenda': return [s.title, ...s.items.map((i) => `${i.label}: ${i.note ?? ''}`)].join(' · ');
    case 'cards': return [s.title, s.lead, ...s.cards.map((c) => `${c.title}: ${c.body}`)].filter(Boolean).join(' · ');
    case 'stat': return [s.title, s.value, s.label, s.body, ...(s.points ?? [])].filter(Boolean).join(' · ');
    case 'columns': return [s.title, s.left.heading, s.left.body, s.right.heading, s.right.body].filter(Boolean).join(' · ');
    case 'timeline': return [s.title, ...s.steps.map((x) => `${x.label}: ${x.note}`)].join(' · ');
    case 'compare': return [s.title, s.leftTitle, s.rightTitle, ...s.rows.map((r) => `${r.a} / ${r.b}`)].join(' · ');
    case 'quote': return [s.quote, s.author, s.role].filter(Boolean).join(' · ');
    case 'grid': return [s.title, ...s.items.map((i) => `${i.title}: ${i.body}`)].join(' · ');
    case 'statement': return [s.kicker, s.statement, s.note].filter(Boolean).join(' · ');
    case 'closing': return [s.title, s.body, ...(s.points ?? []), s.contact].filter(Boolean).join(' · ');
    default: return '';
  }
}

/** A character that does not belong to the deck's script. An Arabic deck may carry Arabic letters,
 *  Latin letters and digits, and punctuation; anything else (Hebrew, Cyrillic, Greek, CJK) is a
 *  substitution the writer made while generating fast, and it reads correctly by meaning, so only a
 *  character-class check catches it. */
const ARABIC_RANGE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
/** The scripts a deck must never carry when it is written in Arabic or Latin: Greek, Cyrillic, Hebrew,
 *  Syriac, Thaana, the Indic scripts, Thai, Georgian, Hangul, kana, CJK. Listing them is safer than
 *  allowing only what looks familiar - a decorative symbol is not a wrong alphabet, and refusing a deck
 *  over a bullet would be its own defect. */
const FOREIGN_SCRIPT =
  /[\u0370-\u03FF\u0400-\u052F\u0590-\u05FF\u0700-\u074F\u0780-\u07BF\u0900-\u0DFF\u0E00-\u0EFF\u10A0-\u10FF\u1100-\u11FF\u1E00-\u1FFF\u2E80-\u2FDF\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF]/;
export function foreignScriptChars(text: string): { ch: string; code: string }[] {
  const bad: { ch: string; code: string }[] = [];
  for (const ch of text) {
    if (!FOREIGN_SCRIPT.test(ch)) continue;
    bad.push({ ch, code: 'U+' + (ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0') });
  }
  return bad;
}

/** Hebrew letters that stand in for an Arabic letter with the same glyph shape. Used only as a last
 *  repair when a rewrite did not clear a foreign character: the word keeps its shape and its meaning,
 *  and the repair is logged rather than hidden. */
const HEBREW_TO_ARABIC: Record<string, string> = {
  '\u05D0': 'ا', '\u05D1': 'ب', '\u05D2': 'ج', '\u05D3': 'د', '\u05D4': 'ه', '\u05D5': 'و',
  '\u05D6': 'ز', '\u05D7': 'ح', '\u05D8': 'ط', '\u05D9': 'ي', '\u05DA': 'ك', '\u05DB': 'ك',
  '\u05DC': 'ل', '\u05DD': 'م', '\u05DE': 'م', '\u05DF': 'ن', '\u05E0': 'ن', '\u05E1': 'س',
  '\u05E2': 'ع', '\u05E3': 'ف', '\u05E4': 'ف', '\u05E5': 'ص', '\u05E6': 'ص', '\u05E7': 'ق',
  '\u05E8': 'ر', '\u05E9': 'ش', '\u05EA': 'ت',
};

/** The last gate before a deck is built: replace a Hebrew lookalike with the Arabic letter it stands
 *  for, and report anything still foreign so the caller can refuse the run instead of shipping it. */
export function repairForeignScript(text: string): { text: string; repaired: string[]; left: string[] } {
  const repaired: string[] = [];
  const left: string[] = [];
  let out = '';
  for (const ch of text) {
    if (!FOREIGN_SCRIPT.test(ch)) {
      out += ch;
      continue;
    }
    const ar = HEBREW_TO_ARABIC[ch];
    if (ar) {
      out += ar;
      repaired.push(ch);
    } else {
      left.push(ch);
    }
  }
  return { text: out, repaired, left };
}

/** An instruction the writer left in the slide instead of content: a note to itself that a reader sees
 *  as the slide's text. */
const META_LINE =
  /إن وجدت|إن أمكن|إن توفرت|إن وُجد|اذكر|اكتب |أضف |أدخل |استخدم |اختر |لا تنس|يمكنك|ركّز على|حاول |عرض إحصائية|أدرج /;

/** What is wrong with this deck, slide by slide. Empty means it is ready to build. */
export function deckProblems(deck: RichDeck): { slide: number; problem: string }[] {
  const out: { slide: number; problem: string }[] = [];
  const slides = deck.slides ?? [];
  if (slides.length < 4) out.push({ slide: 0, problem: 'The deck has too few slides. Write the full deck.' });
  slides.forEach((s, i) => {
    const n = words(slideText(s));
    // A character from another script, an instruction left in as content, or a body that restates its
    // own title: three ways a slide can look finished and read wrong. All three are checked here so
    // both deck paths rewrite the slide before anything is built.
    const body = slideText(s);
    const foreign = foreignScriptChars(body);
    if (foreign.length)
      out.push({
        slide: i,
        problem: `This slide contains characters from another script: ${foreign
          .slice(0, 3)
          .map((f) => `«${f.ch}» (${f.code})`)
          .join(', ')}. Rewrite every word in the deck's own script, letter by letter.`,
      });
    const metaLine = body.split(' · ').find((l) => META_LINE.test(l));
    if (metaLine)
      out.push({
        slide: i,
        problem: `This slide carries an instruction to yourself instead of content: «${metaLine.slice(0, 90)}». Write the content itself, or drop that line; a reader must never see a note about what the slide should contain.`,
      });
    const norm = (x: string) => x.replace(/[\s\u0640\u060C.,:;·\-–—«»"']/g, '');
    const parts = body.split(' · ').map(norm).filter(Boolean);
    // Port note: DeckSlide's QuoteSlide carries no title, and Studio's file read s.title on the union
    // (type-checked only under the Studio app's looser config). Reading it through `in` keeps the
    // message identical for every slide that has one.
    const slideTitle = "title" in s ? s.title : "";
    if (parts.length > 1 && parts[1] && parts[0] && (parts[1] === parts[0] || parts[1].startsWith(parts[0])))
      out.push({
        slide: i,
        problem: `The body restates the slide title («${slideTitle}»). The title already says that; the body must say something the title does not.`,
      });
    if (n < MIN_WORDS[s.layout])
      out.push({
        slide: i,
        problem: `This slide carries ${n} words of content; a ${s.layout} slide needs at least ${MIN_WORDS[s.layout]}. Write real, specific content, not headings.`,
      });
    // A stat slide exists to carry a figure. A value of 0, a dash or a placeholder is a number nobody
    // measured, and it reads to a reader as a finding.
    if (s.layout === 'stat' && (!s.value || /^[0٠]+$|^[-—–]$|^غير محدد$|^\?+$/.test(String(s.value).trim())))
      out.push({
        slide: i,
        problem: `This stat slide's value is «${String(s.value ?? '').trim() || 'empty'}», which reads as a measured figure when there is none. Replace it with a short qualitative value in words (for example «تراجع» or «منخفض»), or a real figure only if the brief itself supplies one.`,
      });
    if (s.layout === 'cards' && s.cards.some((c) => words(c.body) < 8))
      out.push({ slide: i, problem: 'A card body is a fragment. Every card needs one or two full sentences.' });
    if (s.layout === 'grid' && s.items.some((c) => words(c.body) < 7))
      out.push({ slide: i, problem: 'A grid cell is a fragment. Every cell needs a full explanatory line.' });
    if (s.layout === 'timeline' && s.steps.some((x) => words(x.note) < 6))
      out.push({ slide: i, problem: 'A timeline step has no explanation. Each step needs a real note.' });
    if (s.layout === 'compare' && s.rows.some((r) => words(r.a) < 4 || words(r.b) < 4))
      out.push({ slide: i, problem: 'A comparison row is empty on one side. Every row needs both sides.' });
    if (s.layout === 'agenda' && s.items.length < 4)
      out.push({ slide: i, problem: 'The agenda needs at least four real items.' });
    if (s.layout === 'columns' && (words(s.left.body) < 22 || words(s.right.body) < 22))
      out.push({ slide: i, problem: 'One column is a stub. Both columns need a real paragraph.' });
  });
  // No two neighbouring slides share a layout, and no body layout runs more than twice.
  const seen: Record<string, number> = {};
  slides.forEach((s, i) => {
    if (i && slides[i - 1].layout === s.layout && s.layout !== 'cards')
      out.push({ slide: i, problem: `This slide repeats the previous slide's layout (${s.layout}). Use a different layout.` });
    seen[s.layout] = (seen[s.layout] ?? 0) + 1;
  });
  for (const [k, v] of Object.entries(seen))
    if (BODY_LAYOUTS.includes(k as SlideLayout) && v > 2)
      out.push({ slide: slides.findIndex((s) => s.layout === k), problem: `The ${k} layout is used ${v} times; twice is the maximum.` });
  return out;
}

/** Turn the planner's raw slide list into the deck's real sequence: a cover, body slides on
 *  different layouts, a closing slide. Enforced here so both deck paths (the documents page and
 *  the chat presentation tool) produce the same shape, whatever the model returned. */
export function planSequence(
  raw: unknown[],
  want: number,
  allowQuote = true
): { layout: SlideLayout; title: string; goal: string }[] {
  const bodies = allowQuote ? BODY_LAYOUTS : BODY_LAYOUTS.filter((l) => l !== 'quote');
  const slides = (Array.isArray(raw) ? raw : []) as any[];
  const body: SlideLayout[] = [];
  let prev: SlideLayout | null = null;
  const middle = slides.slice(1, Math.max(1, Math.min(slides.length, want) - 1));
  for (const x of middle) {
    const want0 = String(x?.layout ?? '') as SlideLayout;
    const counts = new Map<SlideLayout, number>();
    for (const b of body) counts.set(b, (counts.get(b) ?? 0) + 1);
    let pick: SlideLayout | null =
      bodies.includes(want0) && want0 !== prev && (counts.get(want0) ?? 0) < 2 ? want0 : null;
    if (!pick)
      pick =
        bodies.find((l) => l !== prev && (counts.get(l) ?? 0) < 2 && l !== 'stat' && l !== 'quote') ??
        'cards';
    body.push(pick);
    prev = pick;
  }
  const title = (x: any, max: number) => String(x?.title ?? '').trim().slice(0, max);
  const goal = (x: any, max: number) => String(x?.goal ?? '').trim().slice(0, max);
  return [
    { layout: 'hero' as SlideLayout, title: title(slides[0], 90), goal: goal(slides[0], 150) },
    ...body.map((layout, i) => ({
      layout,
      title: title(middle[i], 80),
      goal: goal(middle[i], 160),
    })),
    {
      layout: 'closing' as SlideLayout,
      title: title(slides[slides.length - 1], 80),
      goal: goal(slides[slides.length - 1], 160),
    },
  ];
}

/** A contact line is the user's own detail. A model that has never been told one will still
 *  print one, so anything that is not in the source text is dropped: a made-up email on the
 *  closing slide is a wrong claim, not a nice touch. */
export function stripInventedContact<T extends { slides: DeckSlide[] }>(deck: T, source: string): T {
  const src = String(source ?? '').toLowerCase();
  deck.slides = deck.slides.map((s) => {
    if (s.layout !== 'closing' || !s.contact) return s;
    const c = s.contact.toLowerCase().replace(/^(?:للتواصل|contact|email|البريد الإلكتروني)\s*[:：]?\s*/i, '').trim();
    const bare = c.replace(/^[^\w\u0600-\u06FF]+|[^\w\u0600-\u06FF]+$/g, '');
    return src.includes(c) || (bare.length > 3 && src.includes(bare)) ? s : { ...s, contact: undefined };
  });
  return deck;
}

// ---------------------------------------------------------------- source rules
// A deck is only as trustworthy as what it does not say. These rules are structural: the model
// cannot put a quote, a name or a figure on a slide unless the brief carries it.

const AR_DIGITS: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
};
export const normDigits = (s: string) =>
  String(s ?? '')
    .replace(/[\u0660-\u0669]/g, (d) => AR_DIGITS[d] ?? d)
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

/** A quote slide may only exist when the brief itself contains a quotation. */
export const hasQuotedText = (s: string) =>
  /«[^»]{12,}»|“[^”]{12,}”|"[^"]{12,}"/.test(String(s ?? ''));

const numTokens = (s: string) =>
  (normDigits(s).match(/\d[\d.,]*/g) ?? []).map((x) => x.replace(/[.,]+$/, ''));

/** Arabic writes numbers as words as often as digits: both count as a figure. */
const NUM_WORDS =
  /(عشرة|عشرون|عشرين|ثلاثون|ثلاثين|أربعون|أربعين|خمسون|خمسين|ستون|ستين|سبعون|سبعين|ثمانون|ثمانين|تسعون|تسعين|مائة|مئة|مئتان|مئتين|آلاف|ألف|ملايين|مليون|مليارات|مليار|أضعاف|ضعف|ثلث|نصف|ربع)/g;

/** Every sentence that carries a number must carry one the brief already carries. */
const sourceFilter = (text: string, srcNums: Set<string>, srcWords: Set<string>): string => {
  const parts = String(text ?? '').split(/(?<=[.!؟])\s+|\n+/);
  const kept = parts.filter((part) => {
    const nums = numTokens(part);
    if (!nums.every((n) => srcNums.has(n))) return false;
    const words = part.match(NUM_WORDS) ?? [];
    return words.every((w) => srcWords.has(w));
  });
  return kept.join(' ').trim();
};

/** Rewrite a deck so nothing on a slide outruns the brief: no invented quote, no unnamed person
 *  credited, no figure the brief never gave. Returns the same deck shape so the slide count and
 *  the layouts survive. */
export function enforceSourceRules<T extends RichDeck>(deck: T, brief: string): T {
  const srcNums = new Set(numTokens(brief));
  const srcWords = new Set(normDigits(brief).match(NUM_WORDS) ?? []);
  const src = normDigits(brief).toLowerCase();
  const named = (name: string) => {
    const n = String(name ?? '').trim().toLowerCase();
    if (!n) return false;
    if (src.includes(n)) return true;
    const words = n.split(/\s+/).filter((w) => w.length > 2);
    return words.length > 0 && words.every((w) => src.includes(w));
  };
  const fixString = (v: unknown): unknown =>
    typeof v === 'string' ? sourceFilter(v, srcNums, srcWords) : v;
  const walk = (v: any): any => {
    if (typeof v === 'string') return fixString(v);
    if (Array.isArray(v)) return v.map(walk).filter((x) => !(typeof x === 'string' && !x));
    if (v && typeof v === 'object')
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  deck.slides = deck.slides
    .map((s) => {
    let out = walk(s) as DeckSlide;
    if (out.layout === 'quote') {
      const q = 'quote' in out ? out.quote : '';
      const quoteWords = String(q).toLowerCase().split(/\s+/).filter((w) => w.length > 3);
      const overlap =
        quoteWords.length > 0
          ? quoteWords.filter((w) => src.includes(w)).length / quoteWords.length
          : 0;
      const author = 'author' in out ? out.author : undefined;
      if (overlap < 0.6) {
        // The brief never carried this sentence: keep the slide, replace the claim with the
        // deck's own line so nothing is put in anyone's mouth.
        out = {
          layout: 'quote',
          quote: deck.subtitle || deck.title,
          ...(author && named(author) ? { author } : {}),
        } as DeckSlide;
      } else if (author && !named(author)) {
        out = { layout: 'quote', quote: q } as DeckSlide;
      }
    }
    // A slide about clients, partners or results claims relationships the brief must supply:
    // without them the slide is a claim about customers we never had.
    const CLAIM_TOPIC = /(قصص\s*النجاح|قصص\s*نجاح|شركاء|شركاؤنا|شركائنا|شركائهم|عملاؤنا|شهادات|توصيات|آراء\s*العملاء)/;
    const titleOf = String((out as { title?: string }).title ?? '');
    if (CLAIM_TOPIC.test(titleOf) && !CLAIM_TOPIC.test(brief)) return null as unknown as DeckSlide;
    // A line whose only sentence carried an unsourced number is gone: drop the empty card or
    // point rather than leave a blank box on the slide.
    if (out.layout === 'cards') {
      const c = out as { cards: { title: string; body: string }[] };
      const cards = (c.cards ?? []).filter((x) => (x.body ?? '').trim().length > 12);
      if (cards.length < 2) {
        const keep = (c.cards ?? []).slice(0, 2);
        if (keep.length) return { ...out, cards: keep } as DeckSlide;
      } else out = { ...out, cards } as DeckSlide;
    }
    if (out.layout === 'compare') {
      // One side of a comparison losing its sentence means the row has no comparison left:
      // drop the pair instead of printing a hole beside the text.
      const cm = out as { rows?: { a: string; b: string }[] };
      const rows = (cm.rows ?? []).filter((r) => (r.a ?? '').trim() && (r.b ?? '').trim());
      if (rows.length) out = { ...out, rows } as DeckSlide;
    }
    if (out.layout === 'grid') {
      const g = out as { items: { title: string; body: string }[] };
      const items = (g.items ?? []).filter((x) => (x.body ?? '').trim().length > 12);
      if (items.length >= 2) out = { ...out, items } as DeckSlide;
    }
    if (out.layout === 'closing') {
      const cl = out as { points?: string[] };
      const points = (cl.points ?? []).filter((x) => (x ?? '').trim().length > 6);
      out = { ...out, points: points.length ? points : undefined } as DeckSlide;
    }
    if (out.layout === 'stat') {
      const st = out as { value: string; label: string; title?: string; body?: string; points?: string[] };
      const valNums = numTokens(st.value);
      if (!String(st.value ?? '').trim() || !valNums.every((n) => srcNums.has(n))) {
        // No figure the brief supplied means no stat: the idea becomes a cards slide, one card
        // per point, each carrying the sentence that explains it.
        const sentences = String(st.body ?? '')
          .split(/(?<=[.!؟])\s+/)
          .map((x) => x.trim())
          .filter(Boolean);
        const points = (st.points ?? []).filter(Boolean);
        // One sentence cannot honestly fill three cards: without a distinct line per point the
        // slide goes, rather than printing the same paragraph three times.
        if (points.length >= 2 && sentences.length >= points.length) {
          return {
            layout: 'cards',
            title: st.title || st.label,
            lead: st.label,
            cards: points.map((pt, i) => ({ title: pt, body: sentences[i] })),
          } as DeckSlide;
        }
        return null as unknown as DeckSlide;
      }
    }
    return out;
    })
    .filter((x): x is DeckSlide => Boolean(x));
  return deck;
}

// ---------------------------------------------------------------- coercion of model output

/** A number range inside an RTL line must not mirror. A non-breaking or en dash between two
 *  numbers is a bidi-neutral character, so "2000‑2005" draws as "2005‑2000" and a timeline reads
 *  backwards; a plain hyphen between two numbers is resolved as part of the number run and stays
 *  left-to-right. Normalise every dash between digits to that hyphen. */
export const fixRanges = (s: string) =>
  String(s).replace(/(\d)\s*[\u2010\u2011\u2012\u2013\u2014\u2212]\s*(\d)/g, '$1-$2');

const CLOSERS = ['. ', '، ', '؛ ', '؟ ', '! ', ': '];
const clip = (s: unknown, n: number) => {
  const t = fixRanges(fixMixedScript(String(s ?? '').replace(/\s+/g, ' ').trim()));
  if (t.length <= n) return t;
  // Cut back to a whole clause, then to a whole word, and never leave a trailing ellipsis:
  // a slide whose last visible characters are three dots reads as eaten text, not as a summary.
  const head = t.slice(0, n);
  let end = -1;
  for (const mk of CLOSERS) {
    const i = head.lastIndexOf(mk);
    if (i > end) end = i + 1;
  }
  if (end > n * 0.45) return head.slice(0, end).trimEnd();
  const sp = head.lastIndexOf(' ');
  const cut = sp > n * 0.6 ? head.slice(0, sp) : head;
  return cut.trimEnd().replace(/[،؛:\-\u2013\u2014]+$/, '').trimEnd();
};
/** "[غير محدد]", "غير معروف", "N/A", "TBD": the model admitting a field was never filled. A
 *  customer slide must omit the field, never print the admission in the corner. */
const PLACEHOLDER =
  /^[\[\s]*(?:غير محدد|غير معروف|غير مذكور|غير متاح|غير واضح|لا يوجد|لا شيء|مجهول|بدون|n\/?a|null|undefined|none|todo|tbd|xxx|\?+|-{2,}|…)[\]\s.]*$/i;
export const isPlaceholder = (v: unknown) => PLACEHOLDER.test(String(v ?? '').trim());
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, n: number) => (isPlaceholder(v) ? '' : clip(v, n));

/** Turn whatever the model returned for one slide into a well-formed slide of that layout. */
export function coerceSlide(raw: any, layout: SlideLayout): DeckSlide | null {
  const r = raw && typeof raw === 'object' ? raw : {};
  const L = LIMITS;
  switch (layout) {
    case 'hero': {
      const title = str(r.title, L.title);
      if (!title) return null;
      return {
        layout: 'hero', title,
        kicker: str(r.kicker, L.kicker) || undefined,
        subtitle: str(r.subtitle, 190) || undefined,
        meta: arr(r.meta).map((m) => str(m, 40)).filter(Boolean).slice(0, 3),
      };
    }
    case 'agenda': {
      const items = arr(r.items).map((i) => ({ label: str(i?.label ?? i?.title, L.agendaLabel), note: str(i?.note ?? i?.body, L.agendaNote) }))
        .filter((i) => i.label).slice(0, 6);
      if (items.length < 3) return null;
      return { layout: 'agenda', title: str(r.title, L.title) || '', items };
    }
    case 'cards': {
      const cards = arr(r.cards).map((c) => ({ title: str(c?.title, L.cardTitle), body: str(c?.body ?? c?.text, L.cardBody) }))
        .filter((c) => c.title && c.body).slice(0, 3);
      if (cards.length < 2) return null;
      const leadRaw = str(r.lead, L.lead);
      // A lead is one sentence and it ends with a full stop; a cut line reads as a broken sentence.
      const lead = leadRaw
        ? /[.!؟]$/.test(leadRaw)
          ? leadRaw
          : `${leadRaw.replace(/[،؛:\-–—]+$/, '').trimEnd()}.`
        : undefined;
      return { layout: 'cards', title: str(r.title, L.title) || '', lead, cards };
    }
    case 'stat': {
      // The big figure is a number, not a phrase: "4.8 جيجاواط" becomes value "4.8" and the
      // unit rides in the label, so the layout never has to shrink or clip it.
      const rawValue = str(r.value, 40);
      const figure = (rawValue.match(/^[\d٠-٩][\d.,٠-٩\s%+\-×x]*/)?.[0] ?? rawValue).trim();
      const unit = rawValue.slice(figure.length).trim();
      const value = str(figure, L.statValue);
      const label = str([unit, str(r.label, L.statLabel)].filter(Boolean).join(' '), L.statLabel);
      if (!value || !label) return null;
      return {
        layout: 'stat', title: str(r.title, L.kicker) || undefined, value, label,
        body: str(r.body, 220) || undefined,
        points: arr(r.points).map((p) => str(p, L.point)).filter(Boolean).slice(0, 3),
      };
    }
    case 'columns': {
      const left = { heading: str(r.left?.heading, 40), body: str(r.left?.body, L.columnBody) };
      const right = { heading: str(r.right?.heading, 40), body: str(r.right?.body, L.columnBody) };
      if (!left.heading || !right.heading || !left.body || !right.body) return null;
      return { layout: 'columns', title: str(r.title, L.title) || '', left, right };
    }
    case 'timeline': {
      const steps = arr(r.steps).map((s) => ({ label: str(s?.label ?? s?.title, L.stepLabel), note: str(s?.note ?? s?.body, L.stepNote) }))
        .filter((s) => s.label).slice(0, 4);
      if (steps.length < 3) return null;
      return { layout: 'timeline', title: str(r.title, L.title) || '', steps };
    }
    case 'compare': {
      const rows = arr(r.rows).map((x) => ({ a: str(x?.a ?? x?.left, L.compareCell), b: str(x?.b ?? x?.right, L.compareCell) }))
        .filter((x) => x.a && x.b).slice(0, 3);
      if (rows.length < 2) return null;
      return {
        layout: 'compare', title: str(r.title, L.title) || '',
        leftTitle: str(r.leftTitle ?? r.left, 34) || '', rightTitle: str(r.rightTitle ?? r.right, 34) || '', rows,
      };
    }
    case 'quote': {
      const quote = str(r.quote, L.quote);
      if (!quote) return null;
      return { layout: 'quote', quote, author: str(r.author, 50) || undefined, role: str(r.role, 60) || undefined };
    }
    case 'grid': {
      const items = arr(r.items).map((i) => ({ title: str(i?.title, L.gridTitle), body: str(i?.body ?? i?.text, L.gridBody) }))
        .filter((i) => i.title && i.body).slice(0, 4);
      if (items.length < 2) return null;
      return { layout: 'grid', title: str(r.title, L.title) || '', items };
    }
    case 'statement': {
      const statement = str(r.statement ?? r.text ?? r.quote, 180);
      if (!statement) return null;
      return {
        layout: 'statement', statement,
        kicker: str(r.kicker ?? r.title, L.kicker) || undefined,
        note: str(r.note ?? r.body, 160) || undefined,
      };
    }
    case 'closing': {
      const title = str(r.title, L.title);
      if (!title) return null;
      return {
        layout: 'closing', title,
        body: str(r.body, L.closingBody) || undefined,
        points: arr(r.points).map((p) => str(p, 44)).filter(Boolean).slice(0, 3),
        contact: str(r.contact, 70) || undefined,
      };
    }
    default: return null;
  }
}

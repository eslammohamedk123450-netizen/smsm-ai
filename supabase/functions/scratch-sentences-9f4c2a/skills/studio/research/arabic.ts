// Copy of agent/arabic.ts with the double-reversal fix for pdf-lib (fontkit reverses RTL runs itself).
// Arabic text shaping for PDF: converts logical-order Arabic to visual-order
// presentation forms so a left-to-right renderer (pdf-lib) draws it correctly.
// Handles contextual letter forms, the lam-alef ligature, and bidi reordering
// (Arabic runs right-to-left, Latin/digit runs stay left-to-right).

// Packed as: base codepoint -> [isolated, final, initial, medial] codepoints
// (Arabic Presentation Forms-B). Letters without initial/medial forms
// do not join to the next letter.
const T: Record<number, [number, number | null, number | null, number | null]> = {
  0x0621: [0xfe80, null, null, null], // ء
  0x0622: [0xfe81, 0xfe82, null, null], // آ
  0x0623: [0xfe83, 0xfe84, null, null], // أ
  0x0624: [0xfe85, 0xfe86, null, null], // ؤ
  0x0625: [0xfe87, 0xfe88, null, null], // إ
  0x0626: [0xfe89, 0xfe8a, 0xfe8b, 0xfe8c], // ئ
  0x0627: [0xfe8d, 0xfe8e, null, null], // ا
  0x0628: [0xfe8f, 0xfe90, 0xfe91, 0xfe92], // ب
  0x0629: [0xfe93, 0xfe94, null, null], // ة
  0x062a: [0xfe95, 0xfe96, 0xfe97, 0xfe98], // ت
  0x062b: [0xfe99, 0xfe9a, 0xfe9b, 0xfe9c], // ث
  0x062c: [0xfe9d, 0xfe9e, 0xfe9f, 0xfea0], // ج
  0x062d: [0xfea1, 0xfea2, 0xfea3, 0xfea4], // ح
  0x062e: [0xfea5, 0xfea6, 0xfea7, 0xfea8], // خ
  0x062f: [0xfea9, 0xfeaa, null, null], // د
  0x0630: [0xfeab, 0xfeac, null, null], // ذ
  0x0631: [0xfead, 0xfeae, null, null], // ر
  0x0632: [0xfeaf, 0xfeb0, null, null], // ز
  0x0633: [0xfeb1, 0xfeb2, 0xfeb3, 0xfeb4], // س
  0x0634: [0xfeb5, 0xfeb6, 0xfeb7, 0xfeb8], // ش
  0x0635: [0xfeb9, 0xfeba, 0xfebb, 0xfebc], // ص
  0x0636: [0xfebd, 0xfebe, 0xfebf, 0xfec0], // ض
  0x0637: [0xfec1, 0xfec2, 0xfec3, 0xfec4], // ط
  0x0638: [0xfec5, 0xfec6, 0xfec7, 0xfec8], // ظ
  0x0639: [0xfec9, 0xfeca, 0xfecb, 0xfecc], // ع
  0x063a: [0xfecd, 0xfece, 0xfecf, 0xfed0], // غ
  0x0640: [0x0640, 0x0640, 0x0640, 0x0640], // ـ tatweel
  0x0641: [0xfed1, 0xfed2, 0xfed3, 0xfed4], // ف
  0x0642: [0xfed5, 0xfed6, 0xfed7, 0xfed8], // ق
  0x0643: [0xfed9, 0xfeda, 0xfedb, 0xfedc], // ك
  0x0644: [0xfedd, 0xfede, 0xfedf, 0xfee0], // ل
  0x0645: [0xfee1, 0xfee2, 0xfee3, 0xfee4], // م
  0x0646: [0xfee5, 0xfee6, 0xfee7, 0xfee8], // ن
  0x0647: [0xfee9, 0xfeea, 0xfeeb, 0xfeec], // ه
  0x0648: [0xfeed, 0xfeee, null, null], // و
  0x0649: [0xfeef, 0xfef0, null, null], // ى
  0x064a: [0xfef1, 0xfef2, 0xfef3, 0xfef4], // ي
};

// Lam-alef ligatures: alef variant -> [isolated ligature, final ligature]
const LAM_ALEF: Record<number, [number, number]> = {
  0x0627: [0xfefb, 0xfefc], // ﻻ ﻼ
  0x0623: [0xfef7, 0xfef8], // ﻷ ﻸ
  0x0625: [0xfef9, 0xfefa], // ﻹ ﻺ
  0x0622: [0xfef5, 0xfef6], // ﻵ ﻶ
};

const isArabicLetter = (cp: number) => cp >= 0x0621 && cp <= 0x064a && T[cp] !== undefined;
const joinsNext = (cp: number) => {
  const f = T[cp];
  return !!f && f[2] !== null; // has an initial form
};

/** Logical-order Arabic string -> shaped string, still in logical order. */
export function reshapeArabic(input: string): string {
  const chars = [...input];
  const cps = chars.map((c) => c.codePointAt(0)!);
  const out: number[] = [];
  for (let i = 0; i < cps.length; i++) {
    const cp = cps[i];
    const f = T[cp];
    if (!f) {
      out.push(cp);
      continue;
    }
    // neighbors: previous/next letter (diacritics in between are ignored for joining)
    let prevCp = 0;
    for (let j = i - 1; j >= 0; j--) {
      const p = cps[j];
      if (p >= 0x064b && p <= 0x0652) continue; // harakat
      prevCp = p;
      break;
    }
    let nextCp = 0;
    for (let j = i + 1; j < cps.length; j++) {
      const n = cps[j];
      if (n >= 0x064b && n <= 0x0652) continue;
      nextCp = n;
      break;
    }
    const prevJoins = joinsNext(prevCp);
    const nextJoins = isArabicLetter(nextCp);
    // lam-alef ligature
    if (cp === 0x0644 && nextJoins && LAM_ALEF[nextCp]) {
      const lig = LAM_ALEF[nextCp];
      out.push(prevJoins ? lig[1] : lig[0]);
      i++; // skip the alef
      continue;
    }
    let form: number;
    if (prevJoins && nextJoins && f[3] !== null) form = f[3];
    else if (prevJoins && f[1] !== null) form = f[1];
    else if (!prevJoins && nextJoins && f[2] !== null) form = f[2];
    else form = f[0];
    out.push(form);
  }
  return String.fromCodePoint(...out);
}

const isRtlChar = (cp: number) =>
  (cp >= 0xfb50 && cp <= 0xfeff) || // presentation forms (post-reshape)
  (cp >= 0x0600 && cp <= 0x06ff) || // anything Arabic left unshaped
  cp === 0x0020 || // spaces stay with the Arabic run
  cp === 0x060c ||
  cp === 0x061b ||
  cp === 0x061f || // ، ؛ ؟
  cp === 0x066a; // ٪

/** Shaped logical-order string -> visual order for a left-to-right renderer. */
export function toVisual(shaped: string): string {
  const chars = [...shaped];
  const tokens: { rtl: boolean; s: string }[] = [];
  let cur = { rtl: true, s: '' };
  for (const ch of chars) {
    const rtl = isRtlChar(ch.codePointAt(0)!);
    if (rtl !== cur.rtl && cur.s) {
      tokens.push(cur);
      cur = { rtl, s: '' };
    }
    cur.rtl = rtl;
    cur.s += ch;
  }
  if (cur.s) tokens.push(cur);
  return tokens
    .reverse()
    .map((t) => (t.rtl ? [...t.s].reverse().join('') : t.s))
    .join('');
}

// ---- Run-based drawing -------------------------------------------------------------------
// arabicLine() above hands the renderer ONE string, pre-reversed, and relies on fontkit to reverse
// it back when it decides the string is right-to-left. fontkit decides from the first letter it
// sees, so a line that starts with a Latin word is laid out left-to-right and comes out
// character-reversed. Spaces were also treated as Arabic, so a Latin phrase ("Studio Suly") had
// its words swapped. Here the line is split into direction runs and every run is handed to the
// renderer on its own, in a form whose script is the same everywhere in the run.

type Dir = 'R' | 'L' | 'N';

function dirOf(ch: string): Dir {
  const cp = ch.codePointAt(0)!;
  if (cp === 0x060c || cp === 0x061b || cp === 0x061f || cp === 0x066a) return 'N';
  if (cp >= 0x0660 && cp <= 0x0669) return 'L'; // Arabic-Indic digits read left to right
  if (cp >= 0x06f0 && cp <= 0x06f9) return 'L';
  if ((cp >= 0x0600 && cp <= 0x06ff) || (cp >= 0x0750 && cp <= 0x077f) || (cp >= 0xfb50 && cp <= 0xfeff)) return 'R';
  if (/[\p{L}\p{N}]/u.test(ch)) return 'L';
  return 'N';
}

const MIRROR: Record<string, string> = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '«': '»', '»': '«' };

export interface VisualRun {
  /** The string to give the renderer for this run. */
  fed: string;
  rtl: boolean;
}

/** Logical text -> runs in left-to-right drawing order, base direction right-to-left. */
export function arabicRuns(logical: string): VisualRun[] {
  const chars = [...reshapeArabic(logical)];
  const dirs: Dir[] = chars.map(dirOf);
  // A source marker "[3]" is one left-to-right run, brackets included. Left alone, a neutral bracket
  // beside a digit takes the paragraph's direction and the pair renders mirrored, ".[1".
  for (let k = 0; k < chars.length; k++) {
    if (chars[k] !== '[') continue;
    let m = k + 1;
    while (m < chars.length && /[0-9]/.test(chars[m] as string)) m++;
    if (m > k + 1 && m - k - 1 <= 2 && chars[m] === ']') {
      for (let q = k; q <= m; q++) dirs[q] = 'L';
      k = m;
    }
  }
  // Neutrals take the direction of the strong letters around them when both sides agree, and the
  // base direction (right-to-left) otherwise, including at the ends of the line.
  const res: ('R' | 'L')[] = [];
  for (let i = 0; i < chars.length; ) {
    if (dirs[i] !== 'N') {
      res[i] = dirs[i] as 'R' | 'L';
      i++;
      continue;
    }
    let j = i;
    while (j < chars.length && dirs[j] === 'N') j++;
    const before = i > 0 ? (dirs[i - 1] as 'R' | 'L') : 'R';
    const after = j < chars.length ? (dirs[j] as 'R' | 'L') : 'R';
    const d = before === after ? before : 'R';
    for (let k = i; k < j; k++) res[k] = d;
    i = j;
  }
  const groups: { rtl: boolean; s: string[] }[] = [];
  for (let i = 0; i < chars.length; i++) {
    const rtl = res[i] === 'R';
    const last = groups[groups.length - 1];
    if (last && last.rtl === rtl) last.s.push(chars[i]);
    else groups.push({ rtl, s: [chars[i]] });
  }
  groups.reverse(); // right-to-left base: the first run in the text is drawn rightmost
  return groups.map((g) => {
    if (g.rtl) {
      // desired visual = reverse of logical; fontkit reverses a right-to-left run itself, and
      // mirrors brackets, so hand it the logical order with brackets pre-swapped.
      return { rtl: true, fed: g.s.map((c) => MIRROR[c] ?? c).join('') };
    }
    const s = g.s.join('');
    // A left-to-right run whose first letter is an Arabic-Indic digit would be laid out
    // right-to-left by fontkit; pre-reverse it so it still reads left to right.
    const arabicFirst = /^[^\p{L}\p{N}]*[\u0660-\u0669\u06F0-\u06F9]/u.test(s);
    return { rtl: false, fed: arabicFirst ? [...s].reverse().join('') : s };
  });
}

/** One call: logical Arabic -> visual-order presentation forms. */
export function arabicLine(logical: string): string {
  // pdf-lib's fontkit already reverses right-to-left glyph runs, so hand it the reverse of the
  // visual string (brackets swapped); otherwise every Arabic line comes out mirrored.
  const v = toVisual(reshapeArabic(logical));
  return [...v]
    .reverse()
    .map((c) => (c === '(' ? ')' : c === ')' ? '(' : c))
    .join('');
}

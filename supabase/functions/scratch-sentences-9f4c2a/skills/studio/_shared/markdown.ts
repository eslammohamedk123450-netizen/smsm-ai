// Markdown the model writes into a document body, parsed once for every file generator
// (Word and PDF). Nothing here may leave raw markup in a file: bold, headings, lists and tables
// become structure; anything unmatched is stripped rather than printed.

export type Run = { text: string; bold?: boolean; italic?: boolean };
export type Block =
  | { t: 'h'; level: 1 | 2 | 3; runs: Run[] }
  | { t: 'p'; runs: Run[] }
  | { t: 'ul'; runs: Run[] }
  | { t: 'ol'; n: number; runs: Run[] }
  | { t: 'table'; header: Run[][] | null; rows: Run[][][] }
  | { t: 'blank' };

/** Inline markup to runs: **bold**, __bold__, *italic*, _italic_ (word-bounded), `code`, [text](url). */
export function parseInline(src: string): Run[] {
  let s = src.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '$1 ($2)').replace(/`([^`]+)`/g, '$1');
  const runs: Run[] = [];
  const push = (text: string, bold: boolean, italic: boolean) => {
    if (text) runs.push({ text, ...(bold ? { bold } : {}), ...(italic ? { italic } : {}) });
  };
  let bold = false;
  let italic = false;
  let buf = '';
  for (let i = 0; i < s.length; ) {
    const two = s.slice(i, i + 2);
    if (two === '**' || two === '__') {
      // a closer needs an opener's partner somewhere ahead; an unmatched marker is dropped
      push(buf, bold, italic);
      buf = '';
      if (bold || s.indexOf(two, i + 2) !== -1) bold = !bold;
      i += 2;
      continue;
    }
    const ch = s[i];
    if (ch === '*') {
      push(buf, bold, italic);
      buf = '';
      if (italic || s.indexOf('*', i + 1) !== -1) italic = !italic;
      i += 1;
      continue;
    }
    if (ch === '_' && !/[\p{L}\p{N}]/u.test(s[i - 1] ?? ' ') && (italic || /[\p{L}\p{N}]/u.test(s[i + 1] ?? ' '))) {
      if (italic || s.indexOf('_', i + 1) !== -1) {
        push(buf, bold, italic);
        buf = '';
        italic = !italic;
        i += 1;
        continue;
      }
    }
    buf += ch;
    i++;
  }
  push(buf, bold, italic);
  s = '';
  return runs;
}

export const plain = (runs: Run[]): string => runs.map((r) => r.text).join('');

const splitRow = (line: string): string[] => {
  let t = line.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|')) t = t.slice(0, -1);
  return t.split('|').map((c) => c.trim());
};
const isRow = (l: string) => /^\s*\|.*\|\s*$/.test(l) && l.split('|').length >= 3;
const isSep = (l: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l) && l.includes('-') && l.includes('|');

// A document is what the customer sends, so nothing about how it was produced may reach it.
// Models write their own process narration into the body ("تم كتابة الخطاب بناءً على المعلومات التي
// زودني بها المستخدم...", "خطاب شكر الافتراض") and a delivered letter carried both on 6 Dec. This is
// a render-time strip because the prompt has already failed to hold it on two different models.
const NARRATION =
  /(تم (كتابة|إنشاء|إعداد|توليد)|بناءً? على المعلومات|دون الحاجة إلى|زودني|زودتني|المعلومات التي (زود|قدم|أعطى)|لم أتمكن|لا أستطيع|يمكنني أن|سأقوم ب|كمساعد|as an ai|based on the information (you|provided)|i have (written|created|prepared))/iu;
const INTERNAL_LABEL = /(افتراض|افتراضي|ملاحظة داخلية|تعليمات داخلية|assumption)/iu;

const words = (t: string) =>
  t
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

const sameish = (a: string, b: string): boolean => {
  const A = new Set(words(a));
  const B = new Set(words(b));
  if (!A.size || !B.size) return false;
  let hit = 0;
  for (const w of A) if (B.has(w)) hit++;
  return hit / Math.min(A.size, B.size) >= 0.6;
};

function stripNarration(blocks: Block[]): Block[] {
  const out: Block[] = [];
  for (const b of blocks) {
    if (b.t !== 'h' && b.t !== 'p') {
      out.push(b);
      continue;
    }
    const text = plain(b.runs);
    // A delivered application carried "الاسم: ......" and "الهاتف: ......": a blank for the customer to
    // fill is the thing we said we never ship. The label-only line is dropped here and the missing
    // details are declared in one plain sentence in the reply instead.
    if (b.t === 'p' && /^[^:\n]{1,30}[:：]\s*[.…_\-]{3,}\s*$/u.test(text.trim())) continue;
    // A paragraph made only of markup is a marker that lost its heading, never content.
    if (b.t === 'p' && /^[#*_\s]+$/.test(text)) continue;
    if (b.t === 'h') {
      if (INTERNAL_LABEL.test(text)) continue;
      out.push(b);
      continue;
    }
    // A salutation welded to the first sentence ("شركة النور تحية طيبة وبعد، أتقدم إليكم...") is a
    // greeting line of its own: a letter whose greeting is buried at the start of a wall of text is
    // one the customer rewrites.
    const sal = /^(.*?(?:تحية طيبة وبعد|تحياتي الطيبة|السلام عليكم ورحمة الله وبركاته|السلام عليكم)[،,]?)\s+(\S[\s\S]*)$/u.exec(text);
    if (sal && sal[1].length <= 160 && sal[2].length >= 20) {
      out.push({ t: 'p', runs: parseInline(sal[1].trim()) });
      out.push({ t: 'p', runs: parseInline(sal[2].trim()) });
      continue;
    }
    const parts = text.split(/(?<=[.؟!])\s+/u).filter((x) => x.trim());
    const kept = parts.filter((x) => !NARRATION.test(x));
    if (!kept.length) continue;
    const body = kept.join(' ');
    // A date line stays one line. It used to be split at the colon, which broke the stamped date
    // («التاريخ:» and the date as two paragraphs); a dotted placeholder is dropped by the rule above.
    out.push({ t: 'p', runs: parseInline(body) });
  }
  // one title: a heading that repeats the first one is dropped rather than printed twice
  const first = out.find((b) => (b.t === 'h' || b.t === 'p') && plain(b.runs).trim()) as
    | Extract<Block, { t: 'h' | 'p' }>
    | undefined;
  return first
    ? out.filter((b) => !(b.t === 'h' && b !== first && sameish(plain(b.runs), plain(first.runs))))
    : out;
}

export function parseBlocks(content: string): Block[] {
  const lines = content.split(/\r?\n/).map((l) => l.trimEnd());
  const out: Block[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) {
      out.push({ t: 'blank' });
      continue;
    }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      out.push({ t: 'blank' });
      continue;
    }
    if (isRow(line)) {
      const rows: string[][] = [];
      let header: string[] | null = null;
      let j = i;
      while (j < lines.length && (isRow(lines[j]) || isSep(lines[j]))) {
        if (isSep(lines[j])) {
          if (rows.length === 1 && !header) header = rows.shift()!;
        } else rows.push(splitRow(lines[j]));
        j++;
      }
      const cols = Math.max(...[...(header ? [header] : []), ...rows].map((r) => r.length));
      const fit = (r: string[]) => Array.from({ length: cols }, (_, k) => parseInline(r[k] ?? ''));
      out.push({ t: 'table', header: header ? fit(header) : null, rows: rows.map(fit) });
      i = j - 1;
      continue;
    }
    // A marker alone on its line ("#", "##") is a heading whose text the model put on the next line. It
    // used to fall through to a paragraph and Word printed the marker: a delivered docx on 6 Dec carried
    // twelve paragraphs that were a bare "#". The marker heads the next line, or it goes.
    const markerOnly = /^\s*(#{1,6})\s*$/.exec(line);
    if (markerOnly) {
      const level = Math.min(markerOnly[1].length, 3) as 1 | 2 | 3;
      let k = i + 1;
      while (k < lines.length && !lines[k].trim()) k++;
      if (k < lines.length && !/^\s*#{1,6}\s*$/.test(lines[k])) {
        const text = lines[k].replace(/\s*#+\s*$/, '').trim();
        // Only a line that reads as a heading takes the marker: short, and not the end of a sentence.
        // A marker in front of a body line must not turn that paragraph into a heading.
        const headingish = text.length > 0 && text.length <= 70 && text.split(/\s+/).length <= 9 && !/[.؟!،,:：]\s*$/.test(text);
        const runs = parseInline(text);
        if (headingish && plain(runs).trim()) {
          out.push({ t: 'h', level, runs: runs.map((r) => ({ ...r, bold: true })) });
          i = k;
          continue;
        }
      }
      continue;
    }
    const h = /^\s*(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      const level = Math.min(h[1].length, 3) as 1 | 2 | 3;
      const text = h[2].replace(/\s*#+\s*$/, '');
      // A model often writes the heading and its first sentence on one line ("## مقدمة أتوجه إليكم...").
      // A heading is short and carries no sentence end, so when the line carries one, the heading is the
      // part before it and the rest is a paragraph. Without this the whole sentence becomes a bold heading,
      // which is what a delivered letter did on 6 Dec.
      const split = /^(.{3,80}?)([.؟!،:])\s+(.+)$/u.exec(text);
      if (split && split[1].trim().split(/\s+/).length <= 10) {
        out.push({ t: 'h', level, runs: parseInline(split[1].trim()).map((r) => ({ ...r, bold: true })) });
        out.push({ t: 'p', runs: parseInline(split[3]) });
        continue;
      }
      out.push({ t: 'h', level, runs: parseInline(text).map((r) => ({ ...r, bold: true })) });
      continue;
    }
    const ul = /^\s*[-*•]\s+(.*)$/.exec(line);
    if (ul) {
      out.push({ t: 'ul', runs: parseInline(ul[1]) });
      continue;
    }
    const ol = /^\s*(\d{1,3})[.)]\s+(.*)$/.exec(line);
    if (ol) {
      out.push({ t: 'ol', n: Number(ol[1]), runs: parseInline(ol[2]) });
      continue;
    }
    // "#عنوان" with no space after the hashes: a heading in Arabic, where a hashtag has no room before
    // the letter. A line of only markers is never content and is dropped here.
    const glued = /^\s*(#{1,6})([^\s#].*)$/u.exec(line);
    if (glued && /^[\u0600-\u06FF]/.test(glued[2]) && glued[2].split(/\s+/).length <= 12) {
      const level = Math.min(glued[1].length, 3) as 1 | 2 | 3;
      const runs = parseInline(glued[2].trim());
      if (plain(runs).trim()) {
        out.push({ t: 'h', level, runs: runs.map((r) => ({ ...r, bold: true })) });
        continue;
      }
    }
    if (/^[#*_\s]+$/.test(line)) continue;
    out.push({ t: 'p', runs: parseInline(line.replace(/^\s*>\s?/, '')) });
  }
  return stripNarration(out);
}


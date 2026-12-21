// The sources block for a turn that searched, composed by the code and not by the model.
//
// Owner's ruling, 21 Dec, on the live reply of v653: the answer named «المصري اليوم» and carried no
// link, so the person could not check the number. The model's own «المصادر:» line is a title with a
// date and no address; the link guard then removes the URL from the figure sentence (it is not inside
// a block), and the reply ends with no address at all. A source named without a link is close to a
// claim, and the block is the one place a link must survive - it is ours, and the guard already
// exempts it.
//
// So: the block is built here, from the rows the answer actually used, and a block the model wrote
// without links is removed first so there are never two headers.

import { numbersIn } from "./freshness.ts";

export type SourceRow = { title?: unknown; url?: unknown; content?: unknown };

/** Digits of a figure, so «43,000» and «43000» and «٤٣٠٠٠» compare equal. */
const digitsOf = (value: string): string => String(value ?? "")
  .replace(/[٠-٩]/gu, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
  .replace(/٫/gu, ".")
  .replace(/[,٬\s]/gu, "");

/**
 * The figures an answer names, with «ألف» and «مليون» turned into digits: the live reply said «43 ألف
 * جنيه» about a row that says «43,000», and a comparison on the written form found no shared figure at
 * all, so the block came out empty.
 */
const figuresOf = (text: string): string[] => {
  const written = numbersIn(String(text ?? "")).map(digitsOf);
  const scaled: string[] = [];
  for (const match of String(text ?? "").matchAll(/([٠-٩0-9][٠-٩0-9.,٬]*)\s*(ألف|الف|آلاف|مليون)/gu)) {
    const value = Number(digitsOf(match[1]));
    if (Number.isFinite(value) && value > 0) scaled.push(String(Math.round(value * (match[2] === "مليون" ? 1_000_000 : 1000))));
  }
  return [...written, ...scaled];
};

/** The rows whose own text shares a figure with the answer: what the answer actually used. */
export function rowsUsedByAnswer(answer: string, rows: readonly SourceRow[]): SourceRow[] {
  const said = new Set(figuresOf(answer));
  if (said.size === 0) return [];
  const used: SourceRow[] = [];
  for (const row of rows) {
    const text = String(row?.content ?? "");
    const url = String(row?.url ?? "").trim();
    if (!url) continue;
    const figures = figuresOf(text);
    if (figures.some((figure) => said.has(figure))) used.push(row);
  }
  return used;
}

/** The block, numbered, one clickable line per page. Empty when there is nothing to list. */
export function codeSourcesBlock(rows: readonly SourceRow[], limit = 5): string {
  const pages = rows
    .map((row) => ({ title: String(row?.title ?? "").trim(), url: String(row?.url ?? "").trim() }))
    .filter((page) => page.url.length > 0)
    .slice(0, limit);
  if (pages.length === 0) return "";
  return `المصادر:\n${pages.map((page, index) => `${index + 1}. [${page.title || page.url}](${page.url})`).join("\n")}`;
}

/**
 * Remove a sources header the model wrote when its block carries no link.
 *
 * A block with a link is left alone: the model cited a page and the person can open it. A header whose
 * lines carry no address is what the live reply had, and it is replaced by the code's block.
 */
export function dropLinklessSourcesBlock(answer: string): { text: string; dropped: boolean } {
  const lines = String(answer ?? "").split("\n");
  const at = lines.findIndex((line) => /^\s*(?:المصادر|Sources)\s*:?\s*$/u.test(line));
  if (at < 0) return { text: String(answer ?? ""), dropped: false };
  const tail = lines.slice(at).join("\n");
  if (/https?:\/\//u.test(tail)) return { text: String(answer ?? ""), dropped: false };
  return { text: lines.slice(0, at).join("\n").trimEnd(), dropped: true };
}

/** The answer with one sources block: the code's, built from the rows it used. */
export function withCodeSources(answer: string, rows: readonly SourceRow[]): { text: string; changed: boolean } {
  const used = rowsUsedByAnswer(answer, rows);
  const block = codeSourcesBlock(used);
  if (!block) return { text: answer, changed: false };
  const stripped = dropLinklessSourcesBlock(answer);
  const body = stripped.text.trimEnd();
  const next = body.length === 0 ? block : `${body}\n\n${block}`;
  return { text: next, changed: next !== answer };
}

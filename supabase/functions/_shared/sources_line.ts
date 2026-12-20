// supabase/functions/_shared/sources_line.ts
//
// The rows a turn actually opened, read out of the tool results that carried them.
//
// Measured on the benchmark's T6, on two builds: acceptable citations 0 of 8. The rows carried a url
// and a date - the search lane shipped that - but the line was still the model's own sentence, and a
// small model does not reproduce a link it was handed. The fix is that the line is written by the code
// from these rows, at the exit, on both doors.
//
// It reads the loop's own evidence rather than the step's `output_excerpt`, because an excerpt is a
// truncated copy: a url cut in half is the almost-true shape this morning was spent removing. A row
// with no url is not a row. A result that does not parse contributes nothing.

import { hostOf, isEgyptianHost } from "./source_policy.ts";

export type SourceRowForLine = { url: string; title: string; published: string };

/**
 * The source rows inside one turn's evidence.
 *
 * The result is the search tool's own JSON, so this reads the field the tool writes rather than
 * guessing at prose. Both doors use this one function, so they cannot drift into two shapes.
 */
export function searchRowsFrom(evidence: ReadonlyArray<{ tool: string; result: string }>): SourceRowForLine[] {
  const rows: SourceRowForLine[] = [];
  for (const entry of evidence) {
    if (!/search/i.test(entry.tool)) continue;
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(entry.result);
    } catch {
      continue;
    }
    const data = (parsed as { data?: unknown })?.data ?? parsed;
    const list = (data as { results?: unknown })?.results;
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const row = item as { title?: unknown; url?: unknown; published_date?: unknown; date?: unknown };
      const url = String(row?.url ?? "").trim();
      if (!url) continue;
      rows.push({
        url,
        title: String(row?.title ?? "").replace(/\s+/g, " ").trim(),
        published: String(row?.published_date ?? row?.date ?? "").trim(),
      });
    }
  }
  return rows;
}

/**
 * The line itself, in the shape the webhook has always rendered: one row per source, the link on it,
 * the date beside it. Null when there is no row, so a turn that searched nothing gains no line.
 *
 * Both doors call this one function. A second formatter is how the two paths drift.
 */
/**
 * The sources line for an answer.
 *
 * `answer` is the text the person is about to read. When it is given, only the rows the answer used
 * are listed: a row whose url is in the answer, and nothing else. That is a correctness rule, not a
 * preference. Measured on v552: a dollar question returned five search results, one of them carried
 * the price, and all five were printed - 2024, 2025-10-09, 2026-03-30, 2025-10-13. The answer itself
 * was honest and said the figure was 18 October's, and the list under it said the opposite by
 * standing next to it. No row used, no line: an answer with nothing to cite cites nothing.
 *
 * Without `answer` every row is listed, which is what a caller that has already chosen its rows wants.
 */
export function sourcesLine(rows: readonly SourceRowForLine[], options: { answer?: string } = {}): string | null {
  const answer = typeof options.answer === "string" ? options.answer : null;
  const kept = rows
    .map((row) => ({ url: String(row.url ?? "").trim(), title: String(row.title ?? "").trim(), published: String(row.published ?? "").trim() }))
    .filter((row) => row.url.length > 0)
    // The row the answer used is the row whose url the answer carries. The price guard writes the url
    // into the sentence it repairs, so a figure's source is in the text by the time this runs.
    .filter((row) => answer === null || answer.includes(row.url));
  if (kept.length === 0) return null;
  // One line per url. The same page can arrive twice - a search row and a price row are both rows - and
  // two identical lines read as two sources. The one that carries a date wins, because that is the row the
  // answer may date itself from.
  const byUrl = new Map<string, SourceRowForLine>();
  for (const row of kept) {
    const existing = byUrl.get(row.url);
    if (!existing || (!existing.published && row.published)) byUrl.set(row.url, row);
  }
  // A source that is not Egyptian says so beside its link. Owner's ruling, 20 Dec: a local question may
  // be answered from a foreign page - the procedure itself may still be right - but the person has to
  // know which country it came from, because a procedure from another country is a wrong procedure, not
  // a weaker source. The row is marked here rather than in the answer, so it cannot be left out.
  const lines = [...byUrl.values()].map((row) => {
    // One rule for "is this Egyptian", read from the policy, so the line and the filter cannot drift.
    const foreign = hostOf(row.url).length > 0 && !isEgyptianHost(hostOf(row.url));
    return `- ${row.title ? `${row.title} — ` : ""}${row.url}${row.published ? ` (${row.published})` : ""}${foreign ? " · مصدر مش مصري" : ""}`;
  });
  return ["المصادر:", ...lines].join("\n");
}

/**
 * The reply with its sources block taken off.
 *
 * A reply that is a list of sources and nothing else is not an answer: it says where a number might
 * live without saying anything about the question. Measured 20 Dec: an iPhone price question reached
 * the person as six sources and no sentence, and every guard called it "served and backed" because
 * the only thing they measured was that the figures were in the rows.
 */
export function withoutSourcesBlock(answer: string): string {
  const lines = String(answer ?? "").split("\n");
  const out: string[] = [];
  let inside = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^المصادر\s*:?\s*$/u.test(trimmed)) { inside = true; continue; }
    if (inside) {
      // A sources block is the header and the "- " lines under it. Anything else ends the block.
      if (trimmed.startsWith("- ") || trimmed.startsWith("•") || trimmed === "") continue;
      inside = false;
    }
    out.push(line);
  }
  return out.join("\n").trim();
}

/**
 * True when what is left after the sources block still says something.
 *
 * Tightened 20 Dec on the owner's instruction: «عناوين مرقّمة أو لستة لينكات مش جملة». The first version
 * asked for eight letters after the urls were gone, and the iPhone price question walked through it with
 * six rows of «عنوان — https://… (2026-12-20)» and no sentence anywhere - the titles left the letters
 * behind. A row that is a list item is a row, not prose, so it goes with the block; what survives has to
 * be more than one word, because a figure beside a title is still not a sentence.
 */
export function hasWordsAfterSources(answer: string): boolean {
  const lines = withoutSourcesBlock(answer)
    .split("\n")
    // A numbered row, a dash or a bullet is a list item. The sources block carries a header and these
    // do not, which is why both are removed: a list without its header is still a list.
    .filter((line) => !/^\s*(?:\d+\s*[.)\-–—]|[-•*])\s+/u.test(line));
  const body = lines
    .join("\n")
    // A bare list of urls is a sources block that lost its header; a url is not a sentence.
    .replace(/https?:\/\/\S+/gu, " ")
    .replace(/\b\d{4}-\d{2}-\d{2}\b/gu, " ");
  // A body that is only punctuation, a bare figure or a single word is not a sentence either.
  const words = body.split(/[\s\p{P}\p{S}]+/u).filter((word) => word.length >= 2);
  return words.length >= 3;
}

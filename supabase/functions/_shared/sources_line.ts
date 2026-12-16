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
export function sourcesLine(rows: readonly SourceRowForLine[]): string | null {
  const kept = rows
    .map((row) => ({ url: String(row.url ?? "").trim(), title: String(row.title ?? "").trim(), published: String(row.published ?? "").trim() }))
    .filter((row) => row.url.length > 0);
  if (kept.length === 0) return null;
  // One line per url. The same page can arrive twice - a search row and a price row are both rows - and
  // two identical lines read as two sources. The one that carries a date wins, because that is the row the
  // answer may date itself from.
  const byUrl = new Map<string, SourceRowForLine>();
  for (const row of kept) {
    const existing = byUrl.get(row.url);
    if (!existing || (!existing.published && row.published)) byUrl.set(row.url, row);
  }
  const lines = [...byUrl.values()].map((row) => `- ${row.title ? `${row.title} — ` : ""}${row.url}${row.published ? ` (${row.published})` : ""}`);
  return ["المصادر:", ...lines].join("\n");
}

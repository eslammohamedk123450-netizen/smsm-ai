// supabase/functions/ai-router/agent/evidence_digest.ts
//
// The sources block the planner reads after a search.
//
// Two rules decide its shape. The rows keep the order the provider returned them in, because that
// order is its relevance judgement: re-sorting by date would let a clock decide which items an
// answer is written from, and the date is already a field on every row. And the first three rows
// carry the full excerpt while the rest carry a headline and one sentence, because three full
// excerpts are what an answer uses and six are paid for and never mentioned.
//
// Dated rows still come before undated ones, so an undated source cannot crowd out a dated one, and
// the provider's own synthesized answer comes last: it is a summary, not a source.

import { collectSourceDates } from "../../_shared/source_dates.ts";
import { searchAnswerCoversNothing } from "../../_shared/freshness.ts";
import { formatEvidenceRow, formatUndatedEvidenceRow } from "./evidence_rows.ts";

export type EvidenceEntry = { tool: string; result: string };

/** How many rows carry the full excerpt. The rest are compact. */
export const FULL_EXCERPT_ROWS = 3;
/** How many rows the block carries at all. */
export const DIGEST_ROWS = 6;
/** How many results one tool call may contribute. */
const RESULTS_PER_ENTRY = 8;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function buildEvidenceDigest(entries: EvidenceEntry[]): string {
  const dated: Array<{ row: string; date: string; clear: boolean }> = [];
  const undated: string[] = [];
  let position = 0;
  for (const entry of entries.slice(-2)) {
    let parsed: unknown = null;
    try { parsed = JSON.parse(entry.result); } catch { parsed = null; }
    const data = asRecord(asRecord(parsed)?.data);
    const answer = typeof data?.answer === "string" ? data.answer.replace(/\s+/g, " ").trim() : "";
    if (answer && !searchAnswerCoversNothing(answer)) undated.push(`${entry.tool} answer | ${answer.slice(0, 400)}`);
    const results = Array.isArray(data?.results) ? data.results as Array<Record<string, unknown>> : [];
    for (const item of results.slice(0, RESULTS_PER_ENTRY)) {
      const title = typeof item.title === "string" ? item.title : "";
      const content = typeof item.content === "string" ? item.content : "";
      const hay = `${title} ${content.slice(0, 500)}`;
      const published = typeof item.published_date === "string" && /^20\d{2}-\d{2}-\d{2}/.test(item.published_date) ? item.published_date.slice(0, 10) : "";
      const found = collectSourceDates(hay);
      const clearDate = found.find((candidate) => candidate.clear)?.date ?? "";
      const ambiguousDate = found.find((candidate) => !candidate.clear)?.date ?? "";
      const date = published || clearDate || ambiguousDate;
      const clear = Boolean(published) || Boolean(clearDate);
      const url = typeof item.url === "string" ? item.url : "";
      // The outlet, because an answer that carries a date without saying who published it is still
      // an answer the person cannot check.
      const host = (() => {
        try { return new URL(url).host.replace(/^www\./, ""); } catch { return ""; }
      })();
      const item0 = { outlet: host, title, content, url };
      const options = { compact: position >= FULL_EXCERPT_ROWS };
      position += 1;
      if (date) dated.push({ date, clear, row: formatEvidenceRow({ ...item0, date, clear }, options) });
      else undated.push(formatUndatedEvidenceRow(item0, options));
    }
  }
  if (dated.length === 0 && undated.length === 0) {
    // Say it out loud instead of letting the planner answer from memory.
    return "NO USABLE SOURCE: the search tool returned nothing usable for this question.";
  }
  return [...new Set([...dated.map((entry) => entry.row), ...undated])].slice(0, DIGEST_ROWS).join("\n");
}

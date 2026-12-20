// supabase/functions/ai-router/agent/evidence_digest.ts
//
// The sources block the router's loop reads after a search - and the rows the sources line is written from.
//
// Two doors build this block: the direct loop (`_shared/source_quality.ts`, `labelledSearchBlock`) and this
// file. They were built a day apart and they disagreed: the direct loop labelled its rows by what kind of
// page each was, and this one did not, so the door the measured turns actually take handed the model
// unlabelled rows with no kinds and no date sentence. Measured on site-chat v53, 16 Dec: the labelled
// block sat on the door those turns never took. The classification, the order and the date sentence now
// come from `_shared/source_quality.ts` here too, so there is one shape and not two.
//
// Three rules decide this file's shape:
//
//   - A row with no url is not a source and is not rendered. Not a template with an empty slot: the line
//     either carries a page a person can open or it does not exist. Measured on v53: three prices, each
//     followed by an empty pair of brackets exactly where this block puts a url, and the prompt is not
//     recorded anywhere (`ai_model_attempt_logs.request_text` is NULL), so nobody can say whether the url
//     was there and lost or never there at all. A block that cannot render an empty slot cannot produce
//     that sentence again.
//   - The order is what a person would accept: official, news, reference, unknown, notice, social - with
//     the provider's own order kept inside each class, because it is the only relevance judgement anybody
//     made.
//   - The date sentence is a fact about the rows and the clock, and it is only added when the search asked
//     for a day window. It is never a reading of what he typed.

import { collectSourceDates } from "../../_shared/source_dates.ts";
import { searchAnswerCoversNothing } from "../../_shared/freshness.ts";
import { classifySource, dateClause, hostOf, priceDateSentence, rankSources, sourceLabel, type SourceKind } from "../../_shared/source_quality.ts";
import { excerptForAnswer, formatEvidenceRow, formatUndatedEvidenceRow } from "./evidence_rows.ts";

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

/**
 * One source, as both the block and the sources line need it.
 *
 * `url` is never empty: a row without one is dropped before it becomes a DigestRow. That is the property
 * the sources line depends on, and it is the reason this type exists rather than the block being written
 * straight out of the provider's JSON.
 */
export type DigestRow = {
  title: string;
  url: string;
  outlet: string;
  kind: SourceKind;
  label: string;
  /** YYYY-MM-DD, or "" when the page states no date. */
  date: string;
  clear: boolean;
  excerpt: string;
  /** True for the rows past the third, which carry one sentence instead of three. */
  compact: boolean;
};

type RawRow = { title: string; content: string; url: string; published_date: unknown };

/** Every usable row from the last two tool results, with the provider's order intact. */
function rawRows(entries: EvidenceEntry[]): RawRow[] {
  const rows: RawRow[] = [];
  for (const entry of entries.slice(-2)) {
    let parsed: unknown = null;
    try { parsed = JSON.parse(entry.result); } catch { parsed = null; }
    const data = asRecord(asRecord(parsed)?.data);
    const results = Array.isArray(data?.results) ? data.results as Array<Record<string, unknown>> : [];
    for (const item of results.slice(0, RESULTS_PER_ENTRY)) {
      const url = typeof item.url === "string" ? item.url.trim() : "";
      // No url, no source: this row cannot be opened by the person reading the answer, so it is not a row.
      if (!url) continue;
      rows.push({
        title: typeof item.title === "string" ? item.title : "",
        content: typeof item.content === "string" ? item.content : "",
        url,
        published_date: item.published_date,
      });
    }
  }
  return rows;
}

/** The date a row states, from the provider's field first and then from the page's own text. */
function dateOf(row: RawRow): { date: string; clear: boolean } {
  const published = typeof row.published_date === "string" && /^20\d{2}-\d{2}-\d{2}/u.test(row.published_date)
    ? row.published_date.slice(0, 10)
    : "";
  if (published) return { date: published, clear: true };
  const found = collectSourceDates(`${row.title} ${row.content.slice(0, 500)}`);
  const clear = found.find((candidate) => candidate.clear);
  if (clear) return { date: clear.date, clear: true };
  const ambiguous = found[0];
  return ambiguous ? { date: ambiguous.date, clear: false } : { date: "", clear: false };
}

/**
 * The rows both doors read, built once: classified, ordered by what a person accepts, dated, excerpted.
 *
 * The sources line is written from this, which is why the url is guaranteed and the label travels with the
 * row instead of being reconstructed somewhere else.
 */
export function labelledRows(entries: EvidenceEntry[], options: { limit?: number } = {}): DigestRow[] {
  const raw = rawRows(entries);
  if (raw.length === 0) return [];
  // The classification and the order come from the shared module, so this door and the direct loop cannot
  // drift into two shapes again.
  const kindOrdered = rankSources(raw);
  // The class order comes from the shared module's own ranking, so this door and the direct loop cannot
  // drift; what is added here is the rule this file has always had - inside a class, a dated row before an
  // undated one, because an undated page must not crowd out a dated one.
  const classOf = new Map<SourceKind, number>();
  for (const ranked of kindOrdered) if (!classOf.has(ranked.kind)) classOf.set(ranked.kind, classOf.size);
  const kindOf = new Map(kindOrdered.map((ranked) => [ranked.row, ranked.kind]));
  const providerIndex = new Map(raw.map((row, index) => [row, index]));
  const ranked = [...raw].sort((a, b) => {
    const classA = classOf.get(kindOf.get(a) ?? "unknown") ?? 99;
    const classB = classOf.get(kindOf.get(b) ?? "unknown") ?? 99;
    if (classA !== classB) return classA - classB;
    const datedA = dateOf(a).date ? 0 : 1;
    const datedB = dateOf(b).date ? 0 : 1;
    if (datedA !== datedB) return datedA - datedB;
    return (providerIndex.get(a) ?? 0) - (providerIndex.get(b) ?? 0);
  });
  return ranked.slice(0, options.limit ?? DIGEST_ROWS).map((row, index) => {
    const { date, clear } = dateOf(row);
    const kind = classifySource(row);
    const { text, headlineOnly } = excerptForAnswer(row.content, row.title);
    return {
      title: row.title,
      url: row.url,
      outlet: hostOf(row.url),
      kind,
      label: sourceLabel(kind),
      date,
      clear,
      excerpt: headlineOnly ? "[headline only: the source gave no body text]" : text,
      compact: index >= FULL_EXCERPT_ROWS,
    };
  });
}

/** Today in the account's zone. A fact about the clock, not about the question. */
function todayInCairo(now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** Whether the search behind these entries asked the provider for a day window. A fact on the result. */
function askedForDay(entries: EvidenceEntry[]): boolean {
  for (const entry of entries.slice(-2)) {
    let parsed: unknown = null;
    try { parsed = JSON.parse(entry.result); } catch { parsed = null; }
    const data = asRecord(asRecord(parsed)?.data);
    if (Number(data?.window_days) === 1) return true;
  }
  return false;
}

export function buildEvidenceDigest(entries: EvidenceEntry[], options: { now?: Date; question?: string } = {}): string {
  const rows = labelledRows(entries);
  const providerAnswers: string[] = [];
  for (const entry of entries.slice(-2)) {
    let parsed: unknown = null;
    try { parsed = JSON.parse(entry.result); } catch { parsed = null; }
    const answer = typeof asRecord(asRecord(parsed)?.data)?.answer === "string"
      ? String(asRecord(asRecord(parsed)?.data)?.answer).replace(/\s+/g, " ").trim()
      : "";
    if (answer && !searchAnswerCoversNothing(answer)) providerAnswers.push(`${entry.tool} answer | ${answer.slice(0, 400)}`);
  }
  if (rows.length === 0 && providerAnswers.length === 0) {
    // Say it out loud instead of letting the planner answer from memory.
    return "NO USABLE SOURCE: the search tool returned nothing usable for this question.";
  }
  const lines = rows.map((row) => {
    const item = { title: row.title, content: row.excerpt, url: row.url, outlet: row.outlet };
    const label = row.label ? `[${row.label}] ` : "";
    if (!row.date) return `${label}${formatUndatedEvidenceRow(item, { compact: row.compact })}`;
    return `${label}${formatEvidenceRow({ ...item, date: row.date, clear: row.clear }, { compact: row.compact })}`;
  });
  // The date sentence, when the search asked for a day window and the newest row is older than today -
  // and, on a price question, when the newest price is older than its subject allows. A price is the case
  // the day window was never going to catch: the window is what the search asked for, and the subject is
  // what the price is. Measured on v607, the dollar answered from a page dated 2026-09-30 beside «النهاردة».
  const newest = rows.map((row) => row.date).filter(Boolean).sort().at(-1) ?? "";
  const priceDated = options.question ? priceDateSentence(newest, todayInCairo(options.now), options.question) : "";
  const dated = priceDated || (askedForDay(entries) ? dateClause(newest, todayInCairo(options.now)) : "");
  // The provider's own summary comes last: it is a summary, not a source.
  return [...new Set([...lines, ...providerAnswers, ...(dated ? [dated] : [])])].slice(0, DIGEST_ROWS + 3).join("\n");
}

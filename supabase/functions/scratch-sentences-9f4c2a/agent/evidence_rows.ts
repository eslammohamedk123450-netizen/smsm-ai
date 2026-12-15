// supabase/functions/ai-router/agent/evidence_rows.ts
//
// One line per source, written for an answer rather than for a log.
//
// A title and a 120-character snippet is enough to name an item and not enough to say what
// happened in it, so the answer could only repeat the headline. Each row carries the date, the
// outlet, the headline and two or three sentences of the source's own text. Nothing here writes
// prose: the excerpt is the provider's content field or the feed's description, cut, never
// paraphrased. An item whose source gave only a headline says so, instead of being padded.

export type EvidenceItem = {
  title: string;
  content: string;
  url: string;
  outlet: string;
};

/** Two or three sentences, for the rows an answer is written from. */
export const EVIDENCE_EXCERPT_CHARS = 420;

/**
 * The rows past the third carry the headline and one sentence. Six full excerpts is paying for three
 * items an answer will probably never mention; three full and three short is where the value stops.
 */
export const COMPACT_EXCERPT_CHARS = 150;

/** Below this, the source gave no body text worth calling a summary. */
const HEADLINE_ONLY_CHARS = 60;

const normalise = (value: string): string => value.replace(/\s+/g, " ").trim().toLowerCase();

function cleanContent(content: string, title: string): string {
  const lines = content
    .replace(/\r/g, "")
    .replace(/^#+\s*/gm, "")
    .replace(/\*\*/g, "")
    .replace(/[ \t]+/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) return "";
  // A news page repeats its own headline as the first line, and often prints the outlet name
  // under it. Both waste the excerpt, so they are dropped when they match the headline or when a
  // real sentence follows them. The drop repeats, because both can be present at once.
  const wanted = normalise(title);
  for (let guard = 0; guard < 3 && lines.length > 0; guard += 1) {
    const head = normalise(lines[0]);
    const repeatsHeadline = wanted.length > 0 && (head === wanted || head.includes(wanted.slice(0, Math.min(40, wanted.length))));
    const bareSiteName = lines.length > 1 && lines[0].length <= 30 && lines[1].length > lines[0].length + 20;
    if (repeatsHeadline || bareSiteName) lines.shift();
    else break;
  }
  return lines.join(" ").replace(/\s+/g, " ").trim();
}

function cutAtSentence(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const window = text.slice(0, maxChars);
  let cut = -1;
  for (const end of [". ", "؟ ", "! ", "۔ ", ".", "؟", "!"]) {
    cut = Math.max(cut, window.lastIndexOf(end));
  }
  if (cut >= Math.floor(maxChars * 0.5)) return window.slice(0, cut + 1).trim();
  return `${window.trim()}…`;
}

/** The source's own words, cut to two or three sentences, or a plain note that there are none. */
export function excerptForAnswer(content: string, title: string): { text: string; headlineOnly: boolean } {
  const cleaned = cleanContent(content, title);
  if (cleaned.length < HEADLINE_ONLY_CHARS) return { text: "", headlineOnly: true };
  return { text: cutAtSentence(cleaned, EVIDENCE_EXCERPT_CHARS), headlineOnly: false };
}

/** One sentence: the compact form, for the rows past the first three. */
function firstSentence(text: string): string {
  const window = text.slice(0, COMPACT_EXCERPT_CHARS);
  const end = window.search(/[.؟!۔]/u);
  if (end >= 20) return window.slice(0, end + 1).trim();
  if (text.length <= COMPACT_EXCERPT_CHARS) return text;
  return `${window.trim()}…`;
}

export type EvidenceRowOptions = { compact?: boolean };

function bodyFor(item: EvidenceItem, options: EvidenceRowOptions): string {
  const { text, headlineOnly } = excerptForAnswer(item.content, item.title);
  if (headlineOnly) return "[headline only: the source gave no body text]";
  return options.compact ? firstSentence(text) : text;
}

function headFor(item: EvidenceItem, date: string): string {
  return `${date} | ${item.outlet || "unknown"} | ${item.title.replace(/\s+/g, " ").trim() || "(no headline)"}`;
}

/** `date | outlet | headline | what the source says | url`. The date is stated or the row says undated. */
export function formatEvidenceRow(item: EvidenceItem & { date: string; clear: boolean }, options: EvidenceRowOptions = {}): string {
  const date = `${item.date}${item.clear ? "" : " (numeric date, could be month/day)"}`;
  return `${headFor(item, date)} | ${bodyFor(item, options)} | ${item.url}`;
}

export function formatUndatedEvidenceRow(item: EvidenceItem, options: EvidenceRowOptions = {}): string {
  return `${headFor(item, "undated")} | ${bodyFor(item, options)} | ${item.url}`;
}

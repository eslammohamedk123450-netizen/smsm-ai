// What to do when the planner denies a search that actually ran.
//
// A completed web.search with rows in hand is evidence. The draft can still say "I cannot browse"
// or "the search tool is not available", because the model wrote that line before it saw the rows.
// Showing that sentence to the person while the step row shows the search ran is a false statement
// about our own work, so the draft is dropped and the answer is written from the rows themselves.

const DENIALS = [
  /لا\s*(?:أملك|املك)\s*(?:القدرة|إمكانية)/iu,
  /لا\s*أستطيع\s*(?:تصفح|البحث|الوصول)/iu,
  /(?:أداة|خاصية)\s*(?:البحث|تصفح الويب)[^\n]{0,40}(?:غير متوفرة|غير متاح|غير مفعّلة|غير مفعلة|غير مسجلة)/iu,
  /لا\s*يمكنني\s*(?:تصفح|البحث)/iu,
  /(?:cannot|can't|unable to)\s+(?:browse|search|access the (?:web|internet))/iu,
  /(?:search|browsing)\s+(?:tool|feature)\s+is\s+(?:not available|unavailable|disabled)/iu,
];

/** True when the text tells the person a live search is impossible. */
export function answerDeniesSearchRan(answer: string): boolean {
  const text = answer.normalize("NFKC");
  return DENIALS.some((pattern) => pattern.test(text));
}

export type SearchRow = { title?: unknown; url?: unknown; content?: unknown; published_date?: unknown };

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * A plain answer built from the rows a search returned, used when the model's own text would
 * otherwise deny the search. No invented numbers: it quotes the provider's snippets and links.
 */
export function composeSearchAnswer(rows: SearchRow[], isArabic: boolean): string {
  const usable = rows
    .map((row) => ({ title: text(row.title), url: text(row.url), content: text(row.content), published: text(row.published_date) }))
    .filter((row) => row.url && (row.title || row.content))
    .slice(0, 3);
  if (usable.length === 0) return "";
  const lines = usable.map((row, index) => {
    const head = row.title || row.url;
    const date = row.published ? ` (${row.published})` : "";
    const snippet = row.content ? ` — ${row.content.slice(0, 220)}` : "";
    return `${index + 1}. ${head}${date}${snippet}\n${row.url}`;
  });
  const intro = isArabic
    ? "البحث الحي رجع النتائج دي. الرقم النهائي محتاج تأكيد من المصدر لأن الصفحات ممكن تتأخر:"
    : "The live search returned these results. Confirm the final figure on the source page, since pages can lag:";
  return `${intro}\n\n${lines.join("\n\n")}`;
}

/**
 * Row 32 of the failure matrix: the join between "rows exist" and "the draft denies the search".
 * The draft is dropped and the answer is written from the rows; when the rows cannot make an answer
 * the draft stays, because replacing it with nothing would leave the person with no reply at all.
 * `replaced` is what the caller records as the turn's failure reason.
 */
export function replaceDeniedSearchAnswer(
  content: string,
  rows: SearchRow[],
  isArabic: boolean,
): { content: string; replaced: boolean } {
  if (rows.length === 0 || !answerDeniesSearchRan(content)) return { content, replaced: false };
  const composed = composeSearchAnswer(rows, isArabic);
  return composed ? { content: composed, replaced: true } : { content, replaced: false };
}

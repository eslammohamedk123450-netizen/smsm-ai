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

/**
 * The other direction: does this answer say a search happened?
 *
 * answerDeniesSearchRan catches a draft that denies a search which ran. Nothing caught the opposite,
 * and it is the worse one: the model says it looked, quotes a number, and no search ever ran. Before
 * this change the router decided whether to search with a word list, so a turn with no search in it
 * was a turn whose words said it did not need one. Now the model decides, which means a turn can
 * answer a live question with no search at all, and the sentence "بحثت ولقيت" has to be impossible
 * in that turn.
 */
const SEARCH_CLAIMS = [
  // The act of searching is a claim only when the sentence is not also saying the search came up
  // empty: «بحثت ومقدرتش أوصل» is the most honest sentence a failed search can produce, and reading
  // the verb alone as a claim withheld it (15 Dec, caught by a test). The denial veto below is what
  // separates the two, because the verb is identical in both.
  /(?:^|\s)(?:بحثت|دورت|فتشت|لقيت\s+(?:على|في)\s+(?:النت|الإنترنت|الانترنت)|دخلت\s+(?:على|في)\s+(?:النت|الإنترنت))/iu,
  /(?:^|\s)(?:من\s+نتايج\s+البحث|نتايج\s+البحث|المصادر\s+اللي\s+لقيتها|أحدث\s+المصادر|احدث\s+المصادر)/iu,
  // The same claim as a noun phrase. Measured 18 Dec: «البحث اللي عملته رجع من غير أي نتيجة» on a turn
  // where no tool ran - a relative clause naming an act, which the verb patterns above cannot see.
  /(?:^|\s)(?:ال)?بحث\s+اللي\s+(?:عملته|عملتها|شغلته|جريته|دورته)/iu,
  /(?:^|\s)(?:ال)?نتايج\s+اللي\s+(?:رجعت|وصلت|طلعت|جت)/iu,
  /(?:^|\s)(?:ال)?مصادر\s+اللي\s+(?:جبتها|رجعتها|طلعتها)/iu,
  /\b(?:i\s+(?:searched|looked\s+it\s+up|checked\s+online)|my\s+search|search\s+results|according\s+to\s+(?:my|the)\s+search)\b/iu,
];

/**
 * Sentences that say the search did not deliver, which veto a claim.
 *
 * The detector leans towards letting a draft stand: a false positive costs her voice on a truthful
 * sentence, a false negative costs a fabricated number. Those are not equal, and the code leans
 * towards the sentence rather than the number: when it cannot tell «لقيت» from «مش لاقي», it does
 * not withhold.
 */
const SEARCH_DENIALS = [
  /(?:مش|ما|ملقيتش|مقدرتش|معرفتش|مفيش|لم)\s*(?:\S+\s+){0,2}(?:لاقي|لقيت|أوصل|اوصل|ألاقي|الاقي|نتايج|نتائج|نتيجة|بحث)/iu,
  /\b(?:could\s*n[o']?t\s+find|did\s*n[o']?t\s+find|no\s+results|search\s+failed)\b/iu,
];

/** True when the text says the turn searched the web. */
export function claimsSearchRan(answer: string): boolean {
  const text = String(answer ?? "").normalize("NFKC");
  if (SEARCH_DENIALS.some((pattern) => pattern.test(text))) return false;
  return SEARCH_CLAIMS.some((pattern) => pattern.test(text));
}

/** The sentence a turn gets when it claims a search it did not run. */
export function noSearchClaimReply(arabic = true): string {
  return arabic
    ? "ما بحثتش على النت في الرد ده، فمش هقولك إني لقيت حاجة. لو تحب أدور دلوقتي قوللي وأنا أدور."
    : "I did not search the web in this reply, so I will not tell you I found something. Say the word and I will search now.";
}

/**
 * The claim, when no search step completed in this turn.
 *
 * It refuses rather than rewrites: the number the draft carries came from somewhere, and cutting the
 * sentence around it would leave the number standing with no source at all.
 */
export function guardSearchClaims(
  content: string,
  searchRan: boolean,
  arabic: boolean,
): { content: string; withheld: boolean } {
  if (searchRan || !claimsSearchRan(content)) return { content, withheld: false };
  return { content: noSearchClaimReply(arabic), withheld: true };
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

/**
 * Whether the reviewer's feedback asks for a search.
 *
 * Narrow on purpose: a revision that searches on any mention of "find" turns the reviewer into a
 * search trigger for questions that need none. Measured 19 Dec 11:06Z, feedback: "Please run a search
 * for today's USD exchange rate and provide the result with a source" - the retry had no way to make
 * the call, so it rewrote the draft around the gap and the person got the withheld line.
 */
export function asksForASearch(feedback: string): boolean {
  const text = String(feedback ?? "");
  // Measured 20 Dec, turn 5048ba97: the reviewer wrote «Use the search tool to retrieve the current
  // price of the iPhone 17 Pro 256 GB in Egypt and provide that price in the answer.» (read from
  // tool_execution_logs, answer_stage:reviewer_verdict, answer_gate:reviewer_retry_withheld). Every
  // pattern below missed it: "search" was followed by "tool", not by "for" or "the web", so the
  // branch that makes the call never ran and the retry was withheld instead.
  //
  // The imperative is matched, not the noun: «use the search tool» is a request, «used the search
  // tool» is a reviewer praising a draft, and `\buse\s` cannot reach the past tense.
  if (/\buse\s+the\s+search(?:\s+tool)?\b/i.test(text)) return true;
  if (/\b(run|do|make|perform)\s+(a\s+)?search\b|\bsearch\s+(the\s+)?(web|internet|online)\b|\blook\s+(it\s+)?up\b|\bsearch\s+for\b/i.test(text)) return true;
  return /ابحث|دوّر|دور على|بحث على/.test(text);
}

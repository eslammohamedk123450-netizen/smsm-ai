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
 * The fact for the closing turn when her answer denies a search that did run.
 *
 * The composed sentence that used to replace her words is going: it was a template she never saw, and
 * the rows it was built from are the same rows this line carries. What she gets now is the fact, and
 * the sentence is hers.
 */
export function denialFactFor(rows: ReadonlyArray<{ title?: unknown; url?: unknown; content?: unknown; published?: unknown }>): string {
  const named = rows
    .slice(0, 3)
    .map((row) => {
      const title = String(row.title ?? "").trim();
      const url = String(row.url ?? "").trim();
      const date = String(row.published ?? "").trim();
      const said = String(row.content ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
      return [title || url, date ? `(${date})` : "", said].filter(Boolean).join(" ");
    })
    .filter(Boolean);
  if (named.length === 0) return "البحث اشتغل ورجع نتيجة، والإجابة اللي كنت هكتبها قالت إن البحث مش ممكن.";
  return `البحث اشتغل ورجع ${rows.length} نتيجة، وده اللي فيها: ${named.join(" | ")}`;
}

 : { content, replaced: false };
}

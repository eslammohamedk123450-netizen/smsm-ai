// The search itself, and nothing that decides whether to search.
//
// This file used to carry the decision as well: about a hundred and seventy lines of word tables that
// read a sentence and decided it was a search request (EXPLICIT_SEARCH_REQUEST, STUDY_INTENT,
// LIVE_FACT_NOUN with its time and question markers, the office-holder rule, the save-request guard,
// the repository-scope guard), a live-fact test built on the same nouns, a plan that turned the words
// into topic=news and a day window, and two query builders that rewrote his sentence into a search
// phrase. All of it is gone, and the reason is the same for every piece: whether a sentence needs the
// web is a judgement about meaning, and a word list cannot make it. The model reads the sentence and
// chooses web.search, which is a tool on its surface.
//
// What is left is the part a model cannot do for itself: the provider calls, the retry order between
// them, the date normalisation, and the row shape the rest of the router reads. The query is the
// model's own argument now, and so are the two facts the old plan used to derive from words: topic
// (general or news) and time_range (day, week or month).
type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : {};
}

export async function readTavilyApiKey(supabase: { rpc: Function }): Promise<string | null> {
  const { data, error } = await supabase.rpc("suly_service_get_tavily_api_key");
  if (error) throw new Error("Tavily key lookup failed.");
  return typeof data === "string" && data.trim().length > 0 ? data.trim() : null;
}

/**
 * The windows the tool may ask for, and what each one means to the news lane.
 *
 * The tool's argument is one of these three strings or nothing. The day count is what the Bing lane
 * filters by, and it used to come from planWebSearch's reading of the sentence ("today" meant one
 * day, "this week" seven). The model picks the window now; the mapping stays here because it is a
 * property of the providers, not of the request.
 */
export const SEARCH_TIME_RANGES: ReadonlySet<string> = new Set(["day", "week", "month"]);

export function windowDaysForRange(range: string | null): number | null {
  if (range === "day") return 1;
  if (range === "week") return 7;
  if (range === "month") return 30;
  return null;
}

export type WebSearchResult = {
  provider: string | null;
  answer: string | null;
  results: Array<{ title: unknown; url: unknown; content: string | null; published_date: unknown }>;
  attempts: string[];
};

const RETRY_DELAYS_MS = [500, 1500];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** True for questions whose answer changes day to day, where stale pages are wrong answers. */
type TavilyOptions = { news?: boolean; domains?: string[] | null };

async function fetchTavilyOnce(apiKey: string | null, query: string, timeRange: string | null, options: TavilyOptions = {}): Promise<Omit<WebSearchResult, "attempts">> {
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      // A Vault key keeps the keyed path unchanged. Without one, Tavily's
      // documented keyless mode answers the same request shape, rate limited,
      // with no account or credential.
      ...(apiKey ? { "Authorization": `Bearer ${apiKey}` } : { "X-Tavily-Access-Mode": "keyless" }),
    },
    body: JSON.stringify({
      query: query.trim().slice(0, 1000),
      // A news question is asked as a news question: the general index answers it with pages that
      // are not dated, and an undated page cannot be checked against "today".
      search_depth: options.news ? "advanced" : "basic",
      topic: options.news ? "news" : "general",
      max_results: 5,
      include_answer: "advanced",
      include_raw_content: false,
      // The provider leaves the date out unless it is asked for, and a row with no date is a row the
      // answer cannot date. `filter_by_published_date` also drops undated rows, so it is set on the
      // news branch only: a price or a forecast page keeps an old publish date and must survive.
      include_published_date: true,
      ...(options.news ? { filter_by_published_date: true } : {}),
      ...(timeRange ? { time_range: timeRange } : {}),
      ...(options.domains && options.domains.length > 0 ? { include_domains: options.domains } : {}),
    }),
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`tavily_http_${response.status}`);
  const body = asRecord(await response.json());
  return {
    provider: apiKey ? "tavily" : "tavily_keyless",
    answer: typeof body.answer === "string" ? body.answer.slice(0, 5000) : null,
    results: Array.isArray(body.results) ? body.results.slice(0, 5).map((item) => {
      const row = asRecord(item);
      return { title: row.title, url: row.url, content: typeof row.content === "string" ? row.content.slice(0, 1800) : null, published_date: normalizePublishedDate(row.published_date) };
    }) : [],
  };
}

async function fetchTavily(apiKey: string | null, query: string, timeRange: string | null, options: TavilyOptions = {}): Promise<Omit<WebSearchResult, "attempts">> {
  const domains = options.domains && options.domains.length > 0 ? options.domains : null;
  // Narrow first, then widen in a fixed order. A news question keeps its day window even when the
  // narrowed call starves: an old page labelled as today's news is the failure this path exists to
  // avoid. A non-news live fact does widen, because a freshness filter that starves the search is
  // worse than an older page for a price or a forecast.
  const attempts: Array<{ timeRange: string | null; domains: string[] | null }> = [{ timeRange, domains }];
  if (!options.news && timeRange) attempts.push({ timeRange: null, domains });
  if (domains) attempts.push({ timeRange: options.news ? timeRange : null, domains: null });
  let last: Omit<WebSearchResult, "attempts"> | null = null;
  for (const attempt of attempts) {
    last = await fetchTavilyOnce(apiKey, query, attempt.timeRange, { ...options, domains: attempt.domains });
    if (last.results.length > 0 || last.answer) return last;
  }
  return last!;
}

function decodeEntities(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

function readRssTag(item: string, tag: string): string {
  const match = item.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return match ? decodeEntities(match[1]).trim() : "";
}

function stripTags(value: string): string {
  return value.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

/** Bing wraps the article behind a redirect; the real destination is the url parameter. */
function unwrapBingLink(link: string): string {
  const match = link.match(/[?&]url=([^&]+)/);
  if (!match) return link;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return link;
  }
}

/**
 * The provider answers an ISO date on some categories and an RFC-822 string on news, and the
 * digest and the freshness clause read ISO dates only. A date that arrives in the other shape is
 * a date the answer would call missing.
 */
function normalizePublishedDate(value: unknown): string | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  const trimmed = value.trim();
  const iso = trimmed.match(/^(20\d{2}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}

/** RSS pubDate is RFC 822; the digest and the freshness clause read ISO dates. */
function isoDate(pubDate: string): string | null {
  if (!pubDate) return null;
  const parsed = new Date(pubDate);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

/**
 * Second lane: Bing News RSS. A feed is meant for machine reading, every item
 * carries a publication date, and the headlines carry the numbers themselves.
 * No user-agent games: this endpoint answers an identified bot without a wall.
 * It is news-shaped, so a non-news question can come back empty and the chain
 * then reports the honest no-source failure instead of inventing an answer.
 */
async function fetchBingNews(query: string, windowDays: number | null = null): Promise<Omit<WebSearchResult, "attempts">> {
  const response = await fetch(`https://www.bing.com/news/search?q=${encodeURIComponent(query.trim().slice(0, 400))}&format=RSS&setlang=ar`, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; smsm-ai-agent/1.0)", "Accept": "application/rss+xml, application/xml" },
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`bing_news_http_${response.status}`);
  const xml = await response.text();
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 5);
  const results = items.map((match) => {
    const item = match[1];
    const description = readRssTag(item, "description");
    return {
      title: readRssTag(item, "title"),
      url: unwrapBingLink(readRssTag(item, "link")),
      content: description ? stripTags(description).slice(0, 1800) : null,
      published_date: isoDate(readRssTag(item, "pubDate")),
    };
  }).filter((row) => row.title.length > 0 && row.url.length > 0);
  // The feed has no date filter of its own and will hand back a page from 2013 next to a page from
  // this morning. When the question asked for today, an undated row or an older row is not an
  // answer to it, so it is dropped and the chain reports an honest empty instead.
  const cutoff = windowDays ? Date.now() - windowDays * 86_400_000 : null;
  const inWindow = cutoff
    ? results.filter((row) => typeof row.published_date === "string" && row.published_date.length > 0
      && new Date(`${row.published_date}T23:59:59Z`).getTime() >= cutoff)
    : results;
  if (!inWindow.length) throw new Error(windowDays ? "bing_news_none_in_window" : "bing_news_no_results");
  return { provider: "bing_news", answer: null, results: inWindow };
}

/**
 * Exa: a semantic search account of the person's own. Its results carry highlights rather than a
 * snippet, so the row's content is the joined highlights.
 */
async function fetchExa(key: string, query: string, options: { domains?: string[] | null } = {}): Promise<Omit<WebSearchResult, "attempts">> {
  const response = await fetch("https://api.exa.ai/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": key },
    body: JSON.stringify({
      query: query.trim().slice(0, 400),
      type: "auto",
      numResults: 5,
      ...(Array.isArray(options.domains) && options.domains.length > 0 ? { includeDomains: options.domains.slice(0, 10) } : {}),
      contents: { highlights: true },
    }),
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`exa_http_${response.status}`);
  const payload = await response.json().catch(() => null);
  const results = (Array.isArray(payload?.results) ? payload.results : [])
    .map((row: any) => ({
      title: String(row?.title ?? ""),
      url: String(row?.url ?? ""),
      content: String(
        typeof row?.text === "string" && row.text
          ? row.text
          : Array.isArray(row?.highlights)
            ? row.highlights.join("\n")
            : "",
      ).slice(0, 1800),
      published_date: normalizePublishedDate(row?.publishedDate),
    }))
    .filter((row: { title: string; url: string }) => row.title.length > 0 && row.url.length > 0);
  if (!results.length) throw new Error("exa_no_results");
  return { provider: "exa", answer: null, results };
}

/** Keys resolved on demand, so a provider that is never reached never spends a use. */
export type ExtraSearchKeys = { exa?: () => Promise<string | null> };

/**
 * Search with a bounded provider chain: Tavily first with two retries, then the
 * Bing News RSS feed. There is deliberately no HTML-scraping lane: DuckDuckGo's
 * HTML endpoint answers automated clients with a bot challenge, so a scrape lane
 * only looked like a provider while returning nothing, and dressing this bot up
 * as a browser to get past that wall is not something this product does. When no
 * provider answers, the chain says so and the router sends its honest refusal.
 */
/**
 * One page's text, fetched by the provider instead of by us.
 *
 * Some official pages refuse a bot user agent outright - `www.cbe.org.eg` answers our own agent with
 * HTTP 200 and a "Request Rejected" page on every path, including robots.txt - and presenting as a
 * browser to get past that is not something this codebase does. The provider fetches, we parse: the
 * numbers and the date still come from the page itself, and a refusal here is an answer of "no
 * reading", never a guess.
 *
 * Extract needs the keyed mode; without a key this returns null rather than falling back to a keyless
 * endpoint that does not serve it.
 */
export async function extractPageText(apiKey: string | null, url: string): Promise<string | null> {
  if (!apiKey) return null;
  const response = await fetch("https://api.tavily.com/extract", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ urls: [url], extract_depth: "basic", include_images: false }),
    redirect: "error",
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) throw new Error(`tavily_extract_http_${response.status}`);
  const body = asRecord(await response.json());
  const results = Array.isArray(body.results) ? body.results : [];
  const first = asRecord(results[0]);
  const raw = typeof first.raw_content === "string" ? first.raw_content.trim() : "";
  return raw.length > 0 ? raw : null;
}

/**
 * One page's text, out of the search index rather than from a fetch.
 *
 * This is the floor for a tool that must work with no key at all: the provider's keyless mode serves
 * search, and search can be asked for a result's raw content. It is not a substitute for extracting
 * the page - an index may hold an older copy, and a page that changed this morning may come back as
 * yesterday's - so a caller with a key prefers extract and falls back to this only when it has none.
 *
 * `include_domains` keeps the answer to the host we asked about, and the result is only accepted when
 * its URL is the page we asked for: a snippet from a neighbouring page is not that page.
 */
export async function searchPageText(
  apiKey: string | null,
  input: { url: string; query: string },
): Promise<string | null> {
  let host: string;
  try {
    host = new URL(input.url).host;
  } catch {
    return null;
  }
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : { "X-Tavily-Access-Mode": "keyless" }),
    },
    body: JSON.stringify({
      query: input.query.slice(0, 400),
      search_depth: "basic",
      topic: "general",
      max_results: 5,
      include_answer: false,
      include_raw_content: true,
      include_domains: [host],
    }),
    redirect: "error",
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) throw new Error(`tavily_search_http_${response.status}`);
  const body = asRecord(await response.json());
  const results = Array.isArray(body.results) ? body.results : [];
  const wanted = input.url.replace(/\/+$/, "").toLowerCase();
  for (const item of results) {
    const row = asRecord(item);
    const url = typeof row.url === "string" ? row.url.replace(/\/+$/, "").toLowerCase() : "";
    if (url !== wanted) continue;
    const raw = typeof row.raw_content === "string" ? row.raw_content.trim() : "";
    if (raw.length > 0) return raw;
  }
  return null;
}

export async function runWebSearch(apiKey: string | null, query: string, timeRange: string | null = null, options: { news?: boolean; domains?: string[] | null; windowDays?: number | null } = {}, extraKeys: ExtraSearchKeys = {}): Promise<WebSearchResult> {
  const attempts: string[] = [];
  const providers: Array<{ name: string; run: () => Promise<Omit<WebSearchResult, "attempts">> }> = [
    { name: (apiKey ? "tavily" : "tavily_keyless") + (options.news ? "_news" : "") + (timeRange ? `_${timeRange}` : ""), run: () => fetchTavily(apiKey, query, timeRange, options) },
  ];
  // The person's own second search account sits between the primary provider and the keyless feed:
  // it is a real search with content, and it is only asked for once the primary has failed, so a
  // working Tavily key never spends an Exa use.
  if (extraKeys.exa) {
    providers.push({
      name: "exa",
      run: async () => {
        const key = await extraKeys.exa!();
        if (!key) throw new Error("exa_key_missing");
        return await fetchExa(key, query, options);
      },
    });
  }
  providers.push({ name: "bing_news", run: () => fetchBingNews(query, options.windowDays ?? null) });
  for (const provider of providers) {
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
      try {
        const result = await provider.run();
        attempts.push(`${provider.name}:ok`);
        if (result.results.length > 0 || result.answer) return { ...result, attempts };
        attempts.push(`${provider.name}:empty`);
      } catch (error) {
        attempts.push(`${provider.name}:${String(error instanceof Error ? error.message : error).slice(0, 80)}`);
      }
      if (attempt < RETRY_DELAYS_MS.length) await sleep(RETRY_DELAYS_MS[attempt]);
    }
  }
  return { provider: null, answer: null, results: [], attempts };
}

/**
 * One search on one named provider, with the keyless news feed behind it.
 *
 * The router uses this when the distributor has already chosen which account should carry the
 * request: Tavily and Exa are the same job on different accounts, so the choice is made before the
 * call rather than inside it.
 */
export async function runWebSearchOn(
  service: string | null | undefined,
  key: string | null,
  query: string,
  timeRange: string | null = null,
  options: { news?: boolean; domains?: string[] | null; windowDays?: number | null } = {},
): Promise<JsonRecord> {
  const name = (service ?? "tavily").trim().toLowerCase();
  const attempts: string[] = [];
  const primary = name === "exa"
    ? async () => (key ? await fetchExa(key, query, options) : Promise.reject(new Error("exa_key_missing")))
    : async () => await fetchTavily(key, query, timeRange, options);
  try {
    const result = await primary();
    attempts.push(`${name}:ok`);
    if (result.results.length > 0 || result.answer) {
      return { answer: result.answer, results: result.results, provider: result.provider, attempts, window_days: options.windowDays ?? null };
    }
    attempts.push(`${name}:empty`);
  } catch (error) {
    attempts.push(`${name}:${String(error instanceof Error ? error.message : error).slice(0, 80)}`);
  }
  try {
    const feed = await fetchBingNews(query, options.windowDays ?? null);
    attempts.push("bing_news:ok");
    return { answer: feed.answer, results: feed.results, provider: feed.provider, attempts, window_days: options.windowDays ?? null };
  } catch (error) {
    attempts.push(`bing_news:${String(error instanceof Error ? error.message : error).slice(0, 80)}`);
  }
  throw new Error("Web search unavailable on every provider.");
}

export async function runTavilySearch(apiKey: string | null, query: string, timeRange: string | null = null, options: { news?: boolean; domains?: string[] | null; windowDays?: number | null } = {}, extraKeys: ExtraSearchKeys = {}): Promise<JsonRecord> {
  const result = await runWebSearch(apiKey, query, timeRange, options, extraKeys);
  if (!result.provider) throw new Error("Web search unavailable on every provider.");
  return { answer: result.answer, results: result.results, provider: result.provider, attempts: result.attempts, window_days: options.windowDays ?? null };
}

/**
 * The query to send a search provider, derived from what the person actually typed.
 *
 * The planner hands over the whole sentence, and a provider given "search the web right now for the
 * bitcoin price in dollars and tell me the exact current number" returns whatever the noise matches
 * (a hymn video, once). The instruction words carry no meaning for the index, so they are stripped
 * from both ends and what remains is the thing to search for. If stripping leaves nothing, the
 * original sentence is the safer query.
 *
 * One caller is left: _shared/search_intent.ts's searchIntentGate, which only agent/staged_loop.ts
 * uses. The staged engine is off and is scheduled for removal, so this function goes with it. The
 * router's own path does not call it any more: there the query is the model's argument, and the tool
 * schema says so in the field's own description.
 */
export function searchQueryFromMessage(text: string): string {
  const original = text.normalize("NFKC").trim().replace(/\s+/gu, " ");
  if (!original) return original;
  // Cut the sentence at the point where the person stops asking for a search and starts asking for
  // something else ("... and tell me the number"). Everything after that is not a query.
  const head = original.split(/\s+(?:و)?(?:قول|قل|قولي|قلّي)\s+لي(?=\s|$)|\s+and\s+(?:tell|give|show)\s+me(?=\s|$)/iu)[0] ?? original;
  const LEAD = /^(?:(?:please|pls|hey)\s+)?(?:(?:can|could|would)\s+you\s+)?(?:search|look\s+up|find\s+out(?:\s+about)?|browse|google|ابحث|دور\s+على|هات\s+لي)(?=\s|$)/iu;
  const TAIL_WORDS = /^(?:\s+(?:the\s+web|the\s+internet|the\s+net|في\s+الويب|على\s+الويب|في\s+الإنترنت|على\s+الإنترنت|في\s+النت|على\s+النت|في\s+جوجل|على\s+جوجل|الآن|دلوقتي|حالًا|حاليا|right\s+now|now|for|about|عن|على|لي))+\s*/iu;
  let query = head;
  for (let i = 0; i < 6; i += 1) {
    const before = query;
    query = query.replace(LEAD, "").replace(TAIL_WORDS, "");
    if (query === before) break;
  }
  query = query.replace(/^[\s,،.:;-]+|[\s,،.:;-]+$/gu, "").replace(/\s+/gu, " ");
  return query.length >= 2 ? query.slice(0, 400) : original.slice(0, 400);
}

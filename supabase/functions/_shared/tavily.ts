type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : {};
}

export async function readTavilyApiKey(supabase: { rpc: Function }): Promise<string | null> {
  const { data, error } = await supabase.rpc("suly_service_get_tavily_api_key");
  if (error) throw new Error("Tavily key lookup failed.");
  return typeof data === "string" && data.trim().length > 0 ? data.trim() : null;
}

const EXPLICIT_SEARCH_REQUEST = /\b(search|browse|news|latest|recent|today|right now|look up|research|find out)\b|ابحث|دور على|على النت|على الإنترنت|أخبار|آخر الأخبار|الأخبار|اليوم|حاليًا|الآن|مصادر متعددة|في جوجل|على جوجل/iu;
const STUDY_INTENT = /(?:اشرح|اشرحلي|وضح|وضحلي|عرّف|عرف|ما هو|ما هي|ما معنى|معنى|معلومات عن|بحث عن|اعمل(?:لي)? بحث|ابحث عن|الفرق بين|ما الفرق|ايه الفرق|إيه الفرق|ملخص|لخص|قارن|اذكر|فسر|حلل|مصادر عن|how does|explain|define|summarize|compare|difference between)/iu;
const STUDY_DOMAIN = /(?:دراسة|دراسي|المنهج|المادة|مادة|محاضرة|المحاضرات|المحاسبة|محاسبة|إدارة|ادارة|قانون|اقتصاد|نظم المعلومات|نظم معلومات|برمجة|بايثون|جافاسكربت|رياضيات|فيزياء|كيمياء|أحياء|تاريخ|جغرافيا|حديث نبوي|نحو|بلاغة|فقه|computer science|programming|python|javascript|accounting|business|management|law|economics|mathematics|physics|chemistry|biology|history)/iu;

// A live fact is something whose answer changes day to day: prices, exchange
// rates, weather, news, scores, markets. Arabic users ask for these in the
// ordinary spoken form ("الدولار بكام النهاردة؟"), not with the word "ابحث",
// so the keyword list above misses them. Match a live-fact noun together with
// a freshness marker or an interrogative, and leave study questions alone.
const LIVE_FACT_NOUN = /(?:سعر|أسعار|اسعار|السعر|بكام|مواعيد|ميعاد|جدول|جداول|قطارات|قطار|صرف|تحويل العمل(?:ة|ات)|العمل(?:ة|ات)|الدولار|اليورو|الجنيه|الريال|الدرهم|الطقس|طقس|الجو|درجة الحرارة|الحرارة|توقعات|أمطار|امطار|مطر|رياح|رطوبة|أخبار|اخبار|خبر|عاجل|نتيجة|نتائج|مباراة|ماتش|الدوري|هدافين|الترتيب|بورصة|الأسهم|اسهم|سهم|بيتكوين|الذهب|الدهب|عيار|البنزين|السولار|الوقود)/iu;
const LIVE_FACT_TIME = /(?:النهاردة|النهارده|اليوم|بكرة|بكره|دلوقتي|دلوقت|حالي|الآن|الان|امبارح|أمس|الأسبوع|الاسبوع|الشهر|الساعة)/iu;
const LIVE_FACT_QUESTION = /(?:ايه|إيه|كام|بكام|قد ايه|قد إيه|فين|امتى|إمتى|هل|مين|\?|؟)/iu;

// A schedule, a price, a result or the weather is a live fact on its own: the
// user does not have to add "today" for the answer to change overnight.
const STRONG_LIVE_FACT_NOUN = /(?:مواعيد|ميعاد|جدول|جداول|أسعار|اسعار|نتيجة|نتائج|طقس|الطقس)/iu;

/**
 * Who currently holds an office is a live fact without the sentence saying "today".
 *
 * «مين رئيس وزرا إيطاليا دلوقتي» names no price, schedule or score, so the live-fact vocabulary did
 * not see it: a failed search on it fell through to the generic failure sentence instead of the
 * live-source answer that names where the answer lives. An office noun alone is not enough, because
 * «مين مدير المشروع عندنا» asks about our own project rather than about the world, so the question
 * must also ask who and must also mark the present.
 */
const OFFICE_NOUN =
  /(?:رئيس\s+الوزرا|رئيس\s+الوزراء|الوزرا|الوزراء|رئيس|رئيسة|وزير|وزيرة|محافظ|سفير|سفيرة|ملك|أمير|امير|بابا|نائب|prime\s+minister|president|minister|governor|ambassador|king|pope)/iu;
const WHO_QUESTION = /(?:مين|من\s+هو|من\s+هي|مين\s+اللي|who\s+is|who'?s|who\s+are)/iu;
const NOW_MARKER = /(?:دلوقتي|دلوقت|حاليا|حالياً|الآن|الان|النهاردة|النهارده|اليوم|لسه|now|currently|today|right\s+now)/iu;

function isCurrentHolderQuestion(message: string): boolean {
  return WHO_QUESTION.test(message) && OFFICE_NOUN.test(message) && NOW_MARKER.test(message);
}

function isArabicLiveFactQuery(message: string): boolean {
  if (isCurrentHolderQuestion(message)) return true;
  if (STRONG_LIVE_FACT_NOUN.test(message)) return true;
  if (!LIVE_FACT_NOUN.test(message)) return false;
  return LIVE_FACT_TIME.test(message) || LIVE_FACT_QUESTION.test(message);
}

/**
 * A request to keep something for later is not a question about the world.
 *
 * «احفظ إن النهاردة ليلة اختبار الجودة عشان أفتكرها بكرة» carries a time word and a noun, so the
 * live-fact test read it as a question whose answer changes daily: the turn went to the agent loop,
 * the planner repeated a search until the loop guard stopped it, and the person was told she could
 * not see live appointment times. Saving a note is the opposite of needing a live source.
 */
const MEMORY_SAVE_REQUEST =
  /(?:^|[\s،.])(?:احفظ|احفض|سجّل|سجل|متنساش|ما\s*تنساش|افتكر\s+إن|افتكر\s+ان|خليك\s*فاكر|فاكر\s+إن|remember\s+that|save\s+this|note\s+that)/iu;

/**
 * A search inside a repository is not a web search.
 *
 * «ابحث في ريبو smsm-ai عن loop guard» carries a search verb and a repository, so on 14 Dec the
 * router offered web.search, the planner used it with the whole sentence as the query, and the turn
 * came back with a Praison AI docs page about loop guards - evidence for nothing he asked. A message
 * that names a repository and a search is a code search, and github.search_code is the tool for it.
 */
const REPO_SCOPE = /(?:جيت\s*هاب|جيتهاب|github|ريبو|ريبوز|مستودع|مستوضع|مستودعات|repository|\brepo\b)/iu;
const SEARCH_VERB = /(?:ابحث|أبحث|دوّر|دور|بحث|search|find)/iu;

export function isWebSearchRequest(text: string): boolean {
  const message = text.normalize("NFKC").trim();
  if (MEMORY_SAVE_REQUEST.test(message)) return false;
  if (REPO_SCOPE.test(message) && SEARCH_VERB.test(message)) return false;
  // A message carrying a pasted document is material being handed over, not a question about the
  // world. Measured on 14 Dec: a study text whose last sentence said «مشاكل الزراعة اليوم» was read
  // as a search request because «اليوم» is on the list below, and the search query became the whole
  // document - then the same search ran twice and the repeat guard ended the turn. So when the
  // message is long and has a body after a blank line, only the ask is classified: the first block.
  // The keyword lists stay exactly as they are for short asks, where they were built to work.
  const blocks = message.split(/\n\s*\n/).map((block) => block.trim()).filter(Boolean);
  const carriesPastedDocument = message.length >= PASTED_DOCUMENT_CHARS && blocks.length > 1;
  const subject = carriesPastedDocument ? blocks[0] : message;
  if (EXPLICIT_SEARCH_REQUEST.test(subject)) return true;
  if (isArabicLiveFactQuery(subject)) return true;
  return STUDY_INTENT.test(subject) && STUDY_DOMAIN.test(subject);
}

/** A message this long, with a blank line in it, is a document plus an instruction. */
const PASTED_DOCUMENT_CHARS = 400;

export type WebSearchResult = {
  provider: string | null;
  answer: string | null;
  results: Array<{ title: unknown; url: unknown; content: string | null; published_date: unknown }>;
  attempts: string[];
};

const RETRY_DELAYS_MS = [500, 1500];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** True for questions whose answer changes day to day, where stale pages are wrong answers. */
export function isLiveFactQuery(text: string): boolean {
  const message = text.normalize("NFKC");
  // The holder rule below is a new way for a save request to look like a question about the world
  // («احفظ إن مين رئيس إيطاليا دلوقتي…»), so the same guard that keeps a save out of web search
  // keeps it out of the live-source answer.
  if (MEMORY_SAVE_REQUEST.test(message)) return false;
  if (isCurrentHolderQuestion(message)) return true;
  if (isArabicLiveFactQuery(message)) return true;
  return /\b(today|tonight|right now|current(ly)?|latest|this (week|month)|price of|exchange rate|how much is)\b/iu.test(message)
    && /\b(price|rate|cost|worth|weather|score|news|bitcoin|btc|eth|gold|dollar|euro|usd|egp)\b/iu.test(message);
}

const NEWS_NOUN = /(?:أخبار|اخبار|خبر|عاجل|نيوز|\bnews\b|headlines)/iu;
const NEWS_TODAY = /(?:النهاردة|النهارده|اليوم|دلوقتي|دلوقت|حاليا|حالًا|الآن|الان|today|right now)/iu;
const TECH_SUBJECT = /(?:تقن(?:ي|ية|يات|ى)|تكنولوجيا|تيك|technology|\btech\b)/iu;

/**
 * Real technology outlets, kept short because `include_domains` is a hard filter.
 * Each entry was fetched and answered with its own masthead before it was listed here.
 * Used only when the question itself names technology: a general news question must not be
 * narrowed to tech outlets.
 */
export const TECH_NEWS_DOMAINS = ["theverge.com", "techcrunch.com", "arstechnica.com", "engadget.com", "aitnews.com"];

export type WebSearchPlan = {
  query: string;
  news: boolean;
  timeRange: string | null;
  windowDays: number | null;
  domains: string[] | null;
};

/**
 * Everything the provider call needs, derived from the person's own sentence.
 *
 * A question about what happened today is a news question, and a news question asked to a
 * general-purpose index comes back with pages whose publish date nobody can check. So the
 * question is routed to the provider's news category with a short day window, and the answer
 * keeps one day of room: "today" in Cairo is still yesterday in the provider's clock.
 */
export function planWebSearch(message: string): WebSearchPlan {
  const text = message.normalize("NFKC");
  if (!NEWS_NOUN.test(text)) {
    return { query: searchQueryFromMessage(message), news: false, timeRange: isLiveFactQuery(message) ? "day" : null, windowDays: null, domains: null };
  }
  const today = NEWS_TODAY.test(text);
  return {
    query: newsQueryFromMessage(message),
    news: true,
    timeRange: today ? "day" : "week",
    windowDays: today ? 1 : 7,
    domains: TECH_SUBJECT.test(text) ? [...TECH_NEWS_DOMAINS] : null,
  };
}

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

/**
 * The subject of a news question, with the spoken frame and the time word removed.
 *
 * Asked as written, "ايه آخر حاجة حصلت في أخبار التقنية النهاردة؟" came back with nothing at all
 * from the news feed, while "أخبار التقنية" came back with four rows. The frame carries no meaning
 * for the index and the day window carries the "today", so both are cut here. This runs only on the
 * news branch: for a price question the time word is part of what is being asked ("سعر الدولار
 * النهاردة"), and the existing pinned behaviour keeps it.
 */
export function newsQueryFromMessage(text: string): string {
  const base = searchQueryFromMessage(text);
  let query = base
    .replace(/^(?:ايه|إيه|أيه|ماذا|اشمعنى)\s+(?=آخر|احدث|أحدث|اللي|الذي)/iu, "")
    .replace(/^آخر\s+(?:حاج[ةه]|شيء|شئ)\s+حص(?:لت|ل|لت)\s+(?:في|ف)\s+/iu, "")
    .replace(/^آخر\s+(?:الأخبار|الاخبار)\s+(?:في|ف|عن|على)\s+/iu, "أخبار ")
    .replace(/^(?:اللي|الذي)\s+حصل\s+(?:في|ف)\s+/iu, "")
    .replace(/^what(?:'s|s|\s+has)?\s+happened\s+(?:in|with)\s+/iu, "");
  for (let i = 0; i < 3; i += 1) {
    const before = query;
    query = query.replace(/\s+(?:النهاردة|النهارده|اليوم|دلوقتي|دلوقت|الأسبوع\s+ده|this\s+week|today|right\s+now)(?=[\s؟?!]*$)/iu, "");
    if (query === before) break;
  }
  query = query.replace(/^[\s,،.:;-]+|[\s,،.:;-]+$/gu, "").replace(/[\s؟?!]+$/gu, "").replace(/\s+/gu, " ");
  return query.length >= 2 ? query.slice(0, 400) : base;
}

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

function isArabicLiveFactQuery(message: string): boolean {
  if (STRONG_LIVE_FACT_NOUN.test(message)) return true;
  if (!LIVE_FACT_NOUN.test(message)) return false;
  return LIVE_FACT_TIME.test(message) || LIVE_FACT_QUESTION.test(message);
}

export function isWebSearchRequest(text: string): boolean {
  const message = text.normalize("NFKC").trim();
  if (EXPLICIT_SEARCH_REQUEST.test(message)) return true;
  if (isArabicLiveFactQuery(message)) return true;
  return STUDY_INTENT.test(message) && STUDY_DOMAIN.test(message);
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
export function isLiveFactQuery(text: string): boolean {
  const message = text.normalize("NFKC");
  if (isArabicLiveFactQuery(message)) return true;
  return /\b(today|tonight|right now|current(ly)?|latest|this (week|month)|price of|exchange rate|how much is)\b/iu.test(message)
    && /\b(price|rate|cost|worth|weather|score|news|bitcoin|btc|eth|gold|dollar|euro|usd|egp)\b/iu.test(message);
}

async function fetchTavilyOnce(apiKey: string | null, query: string, timeRange: string | null): Promise<Omit<WebSearchResult, "attempts">> {
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      // A Vault key keeps the keyed path unchanged. Without one, Tavily's
      // documented keyless mode answers the same request shape, rate limited,
      // with no account or credential.
      ...(apiKey ? { "Authorization": `Bearer ${apiKey}` } : { "X-Tavily-Access-Mode": "keyless" }),
    },
    body: JSON.stringify({ query: query.trim().slice(0, 1000), search_depth: "basic", topic: "general", max_results: 5, include_answer: "advanced", include_raw_content: false, ...(timeRange ? { time_range: timeRange } : {}) }),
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
      return { title: row.title, url: row.url, content: typeof row.content === "string" ? row.content.slice(0, 1800) : null, published_date: row.published_date ?? null };
    }) : [],
  };
}

async function fetchTavily(apiKey: string | null, query: string, timeRange: string | null): Promise<Omit<WebSearchResult, "attempts">> {
  const fresh = await fetchTavilyOnce(apiKey, query, timeRange);
  if (!timeRange || fresh.results.length > 0 || fresh.answer) return fresh;
  // A freshness filter that starves the search is worse than an old page.
  return await fetchTavilyOnce(apiKey, query, null);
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
async function fetchBingNews(query: string): Promise<Omit<WebSearchResult, "attempts">> {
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
  if (!results.length) throw new Error("bing_news_no_results");
  return { provider: "bing_news", answer: null, results };
}

/**
 * Search with a bounded provider chain: Tavily first with two retries, then the
 * Bing News RSS feed. There is deliberately no HTML-scraping lane: DuckDuckGo's
 * HTML endpoint answers automated clients with a bot challenge, so a scrape lane
 * only looked like a provider while returning nothing, and dressing this bot up
 * as a browser to get past that wall is not something this product does. When no
 * provider answers, the chain says so and the router sends its honest refusal.
 */
export async function runWebSearch(apiKey: string | null, query: string, timeRange: string | null = null): Promise<WebSearchResult> {
  const attempts: string[] = [];
  const providers: Array<{ name: string; run: () => Promise<Omit<WebSearchResult, "attempts">> }> = [
    { name: (apiKey ? "tavily" : "tavily_keyless") + (timeRange ? `_${timeRange}` : ""), run: () => fetchTavily(apiKey, query, timeRange) },
    { name: "bing_news", run: () => fetchBingNews(query) },
  ];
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

export async function runTavilySearch(apiKey: string | null, query: string, timeRange: string | null = null): Promise<JsonRecord> {
  const result = await runWebSearch(apiKey, query, timeRange);
  if (!result.provider) throw new Error("Web search unavailable on every provider.");
  return { answer: result.answer, results: result.results, provider: result.provider, attempts: result.attempts };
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

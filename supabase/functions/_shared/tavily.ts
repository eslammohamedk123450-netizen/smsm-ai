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
const LIVE_FACT_NOUN = /(?:سعر|أسعار|اسعار|السعر|بكام|صرف|تحويل العمل(?:ة|ات)|العمل(?:ة|ات)|الدولار|اليورو|الجنيه|الريال|الدرهم|الطقس|طقس|الجو|درجة الحرارة|الحرارة|توقعات|أمطار|امطار|مطر|رياح|رطوبة|أخبار|اخبار|خبر|عاجل|نتيجة|نتائج|مباراة|ماتش|الدوري|هدافين|الترتيب|بورصة|الأسهم|اسهم|سهم|بيتكوين|الذهب|الدهب|عيار|البنزين|السولار|الوقود)/iu;
const LIVE_FACT_TIME = /(?:النهاردة|النهارده|اليوم|بكرة|بكره|دلوقتي|دلوقت|حالي|الآن|الان|امبارح|أمس|الأسبوع|الاسبوع|الشهر|الساعة)/iu;
const LIVE_FACT_QUESTION = /(?:ايه|إيه|كام|بكام|قد ايه|قد إيه|فين|امتى|إمتى|هل|مين|\?|؟)/iu;

function isArabicLiveFactQuery(message: string): boolean {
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

/**
 * Search Tavily with bounded retries. There is deliberately no HTML-scraping
 * second lane: DuckDuckGo's HTML endpoint answers automated clients with a bot
 * challenge, so a scrape lane would only look like a provider while returning
 * nothing, and dressing this bot up as a browser to get past that wall is not
 * something this product does. A failed search is reported as a failed search.
 */
export async function runWebSearch(apiKey: string | null, query: string, timeRange: string | null = null): Promise<WebSearchResult> {
  const attempts: string[] = [];
  const name = (apiKey ? "tavily" : "tavily_keyless") + (timeRange ? `_${timeRange}` : "");
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      const result = await fetchTavily(apiKey, query, timeRange);
      attempts.push(`${name}:ok`);
      if (result.results.length > 0 || result.answer) return { ...result, attempts };
      attempts.push(`${name}:empty`);
    } catch (error) {
      attempts.push(`${name}:${String(error instanceof Error ? error.message : error).slice(0, 80)}`);
    }
    if (attempt < RETRY_DELAYS_MS.length) await sleep(RETRY_DELAYS_MS[attempt]);
  }
  return { provider: null, answer: null, results: [], attempts };
}

export async function runTavilySearch(apiKey: string | null, query: string, timeRange: string | null = null): Promise<JsonRecord> {
  const result = await runWebSearch(apiKey, query, timeRange);
  if (!result.provider) throw new Error("Web search unavailable on every provider.");
  return { answer: result.answer, results: result.results, provider: result.provider, attempts: result.attempts };
}

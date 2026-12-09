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

export async function runTavilySearch(apiKey: string | null, query: string): Promise<JsonRecord> {
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      // A Vault key keeps the keyed path unchanged. Without one, Tavily's
      // documented keyless mode answers the same request shape, rate limited,
      // with no account or credential.
      ...(apiKey ? { "Authorization": `Bearer ${apiKey}` } : { "X-Tavily-Access-Mode": "keyless" }),
    },
    body: JSON.stringify({ query: query.trim().slice(0, 1000), search_depth: "basic", topic: "general", max_results: 5, include_answer: "advanced", include_raw_content: false }),
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`Tavily returned HTTP ${response.status}.`);
  const body = asRecord(await response.json());
  return {
    answer: typeof body.answer === "string" ? body.answer.slice(0, 5000) : null,
    results: Array.isArray(body.results) ? body.results.slice(0, 5).map((item) => {
      const row = asRecord(item);
      return { title: row.title, url: row.url, content: typeof row.content === "string" ? row.content.slice(0, 1800) : null, published_date: row.published_date ?? null };
    }) : [],
  };
}

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { isWebSearchRequest, planWebSearch, runWebSearch, TECH_NEWS_DOMAINS } from "./tavily.ts";

Deno.test("study questions with an academic subject use live search", () => {
  assertEquals(isWebSearchRequest("معلومات عن بايثون للمبتدئين"), true);
  assertEquals(isWebSearchRequest("اشرحلي حديث نبوي ومعناه"), true);
  assertEquals(isWebSearchRequest("ما هو قانون العرض والطلب؟"), true);
  assertEquals(isWebSearchRequest("قارن بين المحاسبة المالية والإدارية"), true);
});

Deno.test("ordinary greetings and casual chat do not force live search", () => {
  assertEquals(isWebSearchRequest("هلا"), false);
  assertEquals(isWebSearchRequest("إزيك عامل إيه؟"), false);
  assertEquals(isWebSearchRequest("معلومات عنك"), false);
});

Deno.test("explicit Arabic search and freshness requests use live search", () => {
  assertEquals(isWebSearchRequest("ابحث على النت عن أحدث أسعار الهواتف"), true);
  assertEquals(isWebSearchRequest("عايز أخبار اليوم عن الذكاء الاصطناعي"), true);
  assertEquals(isWebSearchRequest("قارن من مصادر متعددة"), true);
});

Deno.test("explicit English web and current-information requests use live search", () => {
  assertEquals(isWebSearchRequest("search the web for current exchange rates"), true);
  assertEquals(isWebSearchRequest("what are the latest product announcements today?"), true);
  assertEquals(isWebSearchRequest("research recent changes in the API"), true);
});

Deno.test("Arabic live-fact questions use live search", () => {
  assertEquals(isWebSearchRequest("ايه سعر الدولار مقابل الجنيه المصري النهاردة؟"), true);
  assertEquals(isWebSearchRequest("الدولار بكام النهاردة في مصر؟"), true);
  assertEquals(isWebSearchRequest("سعر الدولار النهاردة كام؟"), true);
  assertEquals(isWebSearchRequest("ايه توقعات الطقس في طنطا بكرة؟"), true);
  assertEquals(isWebSearchRequest("نتيجة ماتش الأهلي امبارح؟"), true);
  assertEquals(isWebSearchRequest("أخبار مصر النهاردة"), true);
  assertEquals(isWebSearchRequest("عايز أعرف أسعار اللابتوبات دلوقتي"), true);
});

Deno.test("live-fact detection leaves study questions and chat alone", () => {
  assertEquals(isWebSearchRequest("ازاي أبدأ أتعلم بايثون من الصفر؟"), false);
  assertEquals(isWebSearchRequest("اشرحلي يعني إيه تضخم؟"), false);
  assertEquals(isWebSearchRequest("ايه الفرق بين الذكاء الاصطناعي والتعلم الآلي؟"), false);
  assertEquals(isWebSearchRequest("هات آخر ٣ رسائل في الجيميل"), false);
  assertEquals(isWebSearchRequest("اكتبلي رسالة اعتذار لمديري"), false);
});

const BING_RSS = `<rss><channel><item><title>سعر الدولار اليوم في البنوك المصرية.. 53.87 جنيه</title><link>http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=https%3a%2f%2fexample.com%2fnews</link><description>&lt;b&gt;53.87&lt;/b&gt; جنيه للشراء و53.97 للبيع</description><pubDate>Mon, 07 Dec 2026 02:08:00 GMT</pubDate><News:Source>example</News:Source></item></channel></rss>`;

Deno.test("a failing search provider is retried, then the RSS lane answers", async () => {
  const original = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = ((input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("api.tavily.com")) return Promise.resolve(new Response("rate limited", { status: 429 }));
    return Promise.resolve(new Response(BING_RSS, { status: 200 }));
  }) as typeof fetch;
  try {
    const result = await runWebSearch(null, "الدولار بكام النهاردة في مصر؟", "day");
    assertEquals(result.provider, "bing_news");
    assertEquals(result.results.length, 1);
    assertEquals(result.results[0].published_date, "2026-12-07");
    assertEquals(result.results[0].url, "https://example.com/news");
    assertEquals(result.results[0].content, "53.87 جنيه للشراء و53.97 للبيع");
    // Tavily first, with its two bounded retries, and only then the feed.
    assertEquals(calls.filter((url) => url.includes("api.tavily.com")).length, 3);
    assertEquals(calls.filter((url) => url.includes("bing.com/news")).length, 1);
    assertEquals(result.attempts[result.attempts.length - 1], "bing_news:ok");
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test("when no provider answers the chain reports itself unavailable", async () => {
  const original = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = ((input: string | URL | Request) => {
    calls.push(String(input));
    return Promise.resolve(new Response("rate limited", { status: 429 }));
  }) as typeof fetch;
  try {
    const result = await runWebSearch(null, "الدولار بكام النهاردة في مصر؟", "day");
    assertEquals(result.provider, null);
    assertEquals(result.results.length, 0);
    assertEquals(calls.filter((url) => url.includes("api.tavily.com")).length, 3);
    assertEquals(calls.filter((url) => url.includes("bing.com/news")).length, 3);
    // No HTML scrape lane: every attempt stays on a search API or a feed.
    assertEquals(calls.every((url) => url.includes("api.tavily.com") || url.includes("bing.com/news")), true);
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test("a working search provider answers on the first attempt", async () => {
  const original = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = ((input: string | URL | Request) => {
    calls.push(String(input));
    return Promise.resolve(new Response(JSON.stringify({ answer: "53.94 / 54.08", results: [{ title: "CBE", url: "https://www.cbe.org.eg/", content: "53.94", published_date: "2026-12-01" }] }), { status: 200 }));
  }) as typeof fetch;
  try {
    const result = await runWebSearch(null, "الدولار بكام النهاردة في مصر؟", "day");
    assertEquals(calls.length, 1);
    assertEquals(result.provider, "tavily_keyless");
    assertEquals(result.results.length, 1);
    assertEquals(result.attempts, ["tavily_keyless_day:ok"]);
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test("a today-news question is asked as a news question, not as the spoken sentence", () => {
  // Reported live: this sentence was sent to the provider whole, question mark and all, and the
  // news feed answered it with nothing.
  const plan = planWebSearch("ايه آخر حاجة حصلت في أخبار التقنية النهاردة؟");
  assertEquals(plan.query, "أخبار التقنية");
  assertEquals(plan.news, true);
  assertEquals(plan.timeRange, "day");
  assertEquals(plan.windowDays, 1);
  assertEquals(plan.domains, TECH_NEWS_DOMAINS);
});

Deno.test("a general news question keeps its day window and is not narrowed to tech outlets", () => {
  const plan = planWebSearch("أخبار مصر النهاردة");
  assertEquals(plan.query, "أخبار مصر");
  assertEquals(plan.news, true);
  assertEquals(plan.timeRange, "day");
  assertEquals(plan.domains, null);
});

Deno.test("a price question is not a news question and keeps no code-side day window", () => {
  const plan = planWebSearch("الدولار بكام النهاردة في مصر؟");
  assertEquals(plan.news, false);
  assertEquals(plan.timeRange, "day");
  assertEquals(plan.windowDays, null);
  assertEquals(plan.domains, null);
});

Deno.test("the news request asks the provider for news, a day window and dates", async () => {
  const original = globalThis.fetch;
  const bodies: Array<Record<string, unknown>> = [];
  globalThis.fetch = ((_input: string | URL | Request, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
    return Promise.resolve(new Response(JSON.stringify({ answer: "x", results: [{ title: "t", url: "https://www.theverge.com/a", content: "c", published_date: "2026-12-10" }] }), { status: 200 }));
  }) as typeof fetch;
  try {
    await runWebSearch("key", "أخبار التقنية", "day", { news: true, domains: TECH_NEWS_DOMAINS, windowDays: 1 });
    const body = bodies[0];
    assertEquals(body.topic, "news");
    assertEquals(body.search_depth, "advanced");
    assertEquals(body.time_range, "day");
    assertEquals(body.include_published_date, true);
    assertEquals(body.filter_by_published_date, true);
    assertEquals(body.include_domains, TECH_NEWS_DOMAINS);
    assertEquals(body.max_results, 5);
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test("a price search asks for dates without dropping undated price pages", async () => {
  const original = globalThis.fetch;
  const bodies: Array<Record<string, unknown>> = [];
  globalThis.fetch = ((_input: string | URL | Request, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
    return Promise.resolve(new Response(JSON.stringify({ answer: "53.94", results: [{ title: "CBE", url: "https://www.cbe.org.eg/", content: "53.94", published_date: null }] }), { status: 200 }));
  }) as typeof fetch;
  try {
    await runWebSearch("key", "الدولار بكام النهاردة", "day", { news: false, domains: null, windowDays: null });
    const body = bodies[0];
    assertEquals(body.topic, "general");
    assertEquals(body.include_published_date, true);
    // A continuously updated price page keeps an old publish date; filtering by it would drop the
    // page that holds the answer.
    assertEquals(body.filter_by_published_date, undefined);
    assertEquals(body.include_domains, undefined);
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test("the feed lane drops rows outside the window instead of offering them as today's news", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = ((input: string | URL | Request) => {
    if (String(input).includes("api.tavily.com")) return Promise.resolve(new Response("rate limited", { status: 429 }));
    // BING_RSS is dated 2026-12-07: older than the one-day window, and the feed would still serve it.
    return Promise.resolve(new Response(BING_RSS, { status: 200 }));
  }) as typeof fetch;
  try {
    const result = await runWebSearch(null, "أخبار التقنية", "day", { news: true, windowDays: 1 });
    assertEquals(result.provider, null);
    assertEquals(result.results.length, 0);
    assertEquals(result.attempts.includes("bing_news:bing_news_none_in_window"), true);
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test("the feed lane keeps a row published inside the window", async () => {
  const original = globalThis.fetch;
  const fresh = `<rss><channel><item><title>أخبار التقنية اليوم</title><link>http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=https%3a%2f%2fexample.com%2ffresh</link><description>نموذج جديد</description><pubDate>${new Date(Date.now() - 3_600_000).toUTCString()}</pubDate></item></channel></rss>`;
  globalThis.fetch = ((input: string | URL | Request) => {
    if (String(input).includes("api.tavily.com")) return Promise.resolve(new Response("rate limited", { status: 429 }));
    return Promise.resolve(new Response(fresh, { status: 200 }));
  }) as typeof fetch;
  try {
    const result = await runWebSearch(null, "أخبار التقنية", "day", { news: true, windowDays: 1 });
    assertEquals(result.provider, "bing_news");
    assertEquals(result.results.length, 1);
    assertEquals(result.results[0].url, "https://example.com/fresh");
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test("a news result's RFC-822 date is carried as an ISO date the digest can read", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (() => Promise.resolve(new Response(JSON.stringify({
    answer: "x",
    results: [{ title: "كاسبرسكي", url: "https://aitnews.com/a", content: "c", published_date: "Wed, 09 Dec 2026 04:45:20 GMT" }],
  }), { status: 200 }))) as typeof fetch;
  try {
    // Measured live: the news category answers RFC-822, and the digest only reads ISO, so an
    // unnormalised date reached the answer as "undated".
    const result = await runWebSearch("key", "أخبار التقنية", "day", { news: true, domains: null, windowDays: 1 });
    assertEquals(result.results[0].published_date, "2026-12-09");
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test("a search inside a repository is not a web search", () => {
  // 14 Dec: «ابحث في ريبو smsm-ai عن loop guard» went to web.search, and the answer was a Praison
  // AI docs page about loop guards. The repository names the place to look; the web is not it.
  assertEquals(isWebSearchRequest("ابحث في ريبو smsm-ai عن loop guard"), false);
  assertEquals(isWebSearchRequest("دوّر لي على كلمة readGithubConnection في مستودع smsm-ai"), false);
  assertEquals(isWebSearchRequest("search the repo smsm-ai for loop guard"), false);
  // A question about the world is still a web search, repository word or not.
  assertEquals(isWebSearchRequest("بكام كيلو اللحمة النهاردة في مصر؟"), true);
  assertEquals(isWebSearchRequest("مين رئيس وزرا إيطاليا دلوقتي"), true);
});
Deno.test("a pasted document is not a search request because of a word inside it", () => {
  // 14 Dec, live: a study text pasted into the chat carried the sentence «مشاكل الزراعة اليوم» in its
  // last paragraph. «اليوم» is on the explicit-search list, so the whole document became a web-search
  // request and the search query became the document; the second identical search ended the turn. The
  // ask is what gets classified when the message is a document plus an instruction.
  const pasted = "ضيف المادة دي عندي في قسم التعلم وابدأ اسألني منها:\n\n" +
    "الدرس ١ — النيل وأصله\n\n" +
    "النيل أطول أنهار العالم، وطوله حوالي ٦٦٥٠ كيلومتر من منابعه في هضبة البحيرات والحبشة حتى مصبه في البحر المتوسط. يمر النيل في السودان ومصر. ".repeat(3) +
    "\n\nالدرس ٢ — الزراعة\n\n" +
    "تعتمد الزراعة في الدلتا على الري المستمر من الترع، وتقليل الفاقد في الري من أهم مشاكل الزراعة اليوم.";
  assertEquals(isWebSearchRequest(pasted), false, "a pasted document must not become a search");
  // The same word in a short question is still a search: the keyword path is kept for short asks.
  assertEquals(isWebSearchRequest("أخبار الزراعة في مصر اليوم"), true);
  // A long message whose ask itself asks for a search still searches.
  assertEquals(isWebSearchRequest("ابحث على النت عن أسعار الأرز النهاردة\n\n" + "ملاحظاتي عن السوق ".repeat(30)), true);
});

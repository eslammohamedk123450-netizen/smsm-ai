import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { isWebSearchRequest, runWebSearch } from "./tavily.ts";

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

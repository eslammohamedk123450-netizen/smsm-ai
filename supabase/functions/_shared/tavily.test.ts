import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runWebSearch, SEARCH_TIME_RANGES, windowDaysForRange } from "./tavily.ts";







const BING_RSS = `<rss><channel><item><title>سعر الدولار اليوم في البنوك المصرية.. 53.87 جنيه</title><link>http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=https%3a%2f%2fexample.com%2fnews</link><description>&lt;b&gt;53.87&lt;/b&gt; جنيه للشراء و53.97 للبيع</description><pubDate>Mon, 07 Dec 2026 02:08:00 GMT</pubDate><News:Source>example</News:Source></item></channel></rss>`;

Deno.test("a failing search provider is retried, then the RSS lane answers", async () => {
  const calls: string[] = [];
  const stub = ((input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("api.tavily.com")) return Promise.resolve(new Response("rate limited", { status: 429 }));
    return Promise.resolve(new Response(BING_RSS, { status: 200 }));
  }) as unknown as typeof fetch;
  {
    const result = await runWebSearch(null, "الدولار بكام النهاردة في مصر؟", "day", {}, {}, stub);
    assertEquals(result.provider, "bing_news");
    assertEquals(result.results.length, 1);
    assertEquals(result.results[0].published_date, "2026-12-07");
    assertEquals(result.results[0].url, "https://example.com/news");
    assertEquals(result.results[0].content, "53.87 جنيه للشراء و53.97 للبيع");
    // Tavily first, with its two bounded retries, and only then the feed.
    assertEquals(calls.filter((url) => url.includes("api.tavily.com")).length, 3);
    assertEquals(calls.filter((url) => url.includes("bing.com/news")).length, 1);
    assertEquals(result.attempts[result.attempts.length - 1], "bing_news:ok");
  }
});

Deno.test("when no provider answers the chain reports itself unavailable", async () => {
  const calls: string[] = [];
  const stub = ((input: string | URL | Request) => {
    calls.push(String(input));
    return Promise.resolve(new Response("rate limited", { status: 429 }));
  }) as unknown as typeof fetch;
  {
    const result = await runWebSearch(null, "الدولار بكام النهاردة في مصر؟", "day", {}, {}, stub);
    assertEquals(result.provider, null);
    assertEquals(result.results.length, 0);
    assertEquals(calls.filter((url) => url.includes("api.tavily.com")).length, 3);
    assertEquals(calls.filter((url) => url.includes("bing.com/news")).length, 3);
    // No HTML scrape lane: every attempt stays on a search API or a feed.
    assertEquals(calls.every((url) => url.includes("api.tavily.com") || url.includes("bing.com/news")), true);
  }
});

Deno.test("a working search provider answers on the first attempt", async () => {
  const calls: string[] = [];
  const stub = ((input: string | URL | Request) => {
    calls.push(String(input));
    return Promise.resolve(new Response(JSON.stringify({ answer: "53.94 / 54.08", results: [{ title: "CBE", url: "https://www.cbe.org.eg/", content: "53.94", published_date: "2026-12-01" }] }), { status: 200 }));
  }) as unknown as typeof fetch;
  {
    const result = await runWebSearch(null, "الدولار بكام النهاردة في مصر؟", "day", {}, {}, stub);
    assertEquals(calls.length, 1);
    assertEquals(result.provider, "tavily_keyless");
    assertEquals(result.results.length, 1);
    assertEquals(result.attempts, ["tavily_keyless_day:ok"]);
  }
});




Deno.test("the news request asks the provider for news, a day window and dates", async () => {
  const bodies: Array<Record<string, unknown>> = [];
  const stub = ((_input: string | URL | Request, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
    return Promise.resolve(new Response(JSON.stringify({ answer: "x", results: [{ title: "t", url: "https://www.theverge.com/a", content: "c", published_date: "2026-12-10" }] }), { status: 200 }));
  }) as unknown as typeof fetch;
  {
    await runWebSearch("key", "أخبار التقنية", "day", { news: true, domains: ["example.com"], windowDays: 1 }, {}, stub);
    const body = bodies[0];
    assertEquals(body.topic, "news");
    assertEquals(body.search_depth, "advanced");
    assertEquals(body.time_range, "day");
    assertEquals(body.include_published_date, true);
    assertEquals(body.filter_by_published_date, true);
    assertEquals(body.include_domains, ["example.com"]);
    assertEquals(body.max_results, 5);
  }
});

Deno.test("a price search asks for dates without dropping undated price pages", async () => {
  const bodies: Array<Record<string, unknown>> = [];
  const stub = ((_input: string | URL | Request, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
    return Promise.resolve(new Response(JSON.stringify({ answer: "53.94", results: [{ title: "CBE", url: "https://www.cbe.org.eg/", content: "53.94", published_date: null }] }), { status: 200 }));
  }) as unknown as typeof fetch;
  {
    await runWebSearch("key", "الدولار بكام النهاردة", "day", { news: false, domains: null, windowDays: null }, {}, stub);
    const body = bodies[0];
    assertEquals(body.topic, "general");
    assertEquals(body.include_published_date, true);
    // A continuously updated price page keeps an old publish date; filtering by it would drop the
    // page that holds the answer.
    assertEquals(body.filter_by_published_date, undefined);
    assertEquals(body.include_domains, undefined);
  }
});

Deno.test("the feed lane drops rows outside the window instead of offering them as today's news", async () => {
  const stub = ((input: string | URL | Request) => {
    if (String(input).includes("api.tavily.com")) return Promise.resolve(new Response("rate limited", { status: 429 }));
    // BING_RSS is dated 2026-12-07: older than the one-day window, and the feed would still serve it.
    return Promise.resolve(new Response(BING_RSS, { status: 200 }));
  }) as unknown as typeof fetch;
  {
    const result = await runWebSearch(null, "أخبار التقنية", "day", { news: true, windowDays: 1 }, {}, stub);
    assertEquals(result.provider, null);
    assertEquals(result.results.length, 0);
    assertEquals(result.attempts.includes("bing_news:bing_news_none_in_window"), true);
  }
});

Deno.test("the feed lane keeps a row published inside the window", async () => {
  const fresh = `<rss><channel><item><title>أخبار التقنية اليوم</title><link>http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=https%3a%2f%2fexample.com%2ffresh</link><description>نموذج جديد</description><pubDate>${new Date(Date.now() - 3_600_000).toUTCString()}</pubDate></item></channel></rss>`;
  const stub = ((input: string | URL | Request) => {
    if (String(input).includes("api.tavily.com")) return Promise.resolve(new Response("rate limited", { status: 429 }));
    return Promise.resolve(new Response(fresh, { status: 200 }));
  }) as unknown as typeof fetch;
  {
    const result = await runWebSearch(null, "أخبار التقنية", "day", { news: true, windowDays: 1 }, {}, stub);
    assertEquals(result.provider, "bing_news");
    assertEquals(result.results.length, 1);
    assertEquals(result.results[0].url, "https://example.com/fresh");
  }
});

Deno.test("a news result's RFC-822 date is carried as an ISO date the digest can read", async () => {
  const stub = (() => Promise.resolve(new Response(JSON.stringify({
    answer: "x",
    results: [{ title: "كاسبرسكي", url: "https://aitnews.com/a", content: "c", published_date: "Wed, 09 Dec 2026 04:45:20 GMT" }],
  }), { status: 200 }))) as unknown as typeof fetch;
  {
    // Measured live: the news category answers RFC-822, and the digest only reads ISO, so an
    // unnormalised date reached the answer as "undated".
    const result = await runWebSearch("key", "أخبار التقنية", "day", { news: true, domains: null, windowDays: 1 }, {}, stub);
    assertEquals(result.results[0].published_date, "2026-12-09");
  }
});

Deno.test("the tool's window argument maps to the days the news lane filters by", () => {
  // These three strings are the whole of time_range on the tool. The day counts are what the Bing
  // lane filters with, and they used to come from planWebSearch reading "today" and "this week" off
  // the sentence. The model picks the window now, so the mapping is pinned here instead.
  assertEquals([...SEARCH_TIME_RANGES].sort(), ["day", "month", "week"]);
  assertEquals(windowDaysForRange("day"), 1);
  assertEquals(windowDaysForRange("week"), 7);
  assertEquals(windowDaysForRange("month"), 30);
  assertEquals(windowDaysForRange(null), null);
  assertEquals(windowDaysForRange("year"), null);
});

// Added with the conversion on 17 Dec. The chain used to fall through to the global fetch in every
// provider, so a caller that forgot to inject read the live network and the verdict depended on it.
// This goes through the lowest provider, which is where the fallback lived.
Deno.test("a search with no injected fetch refuses instead of reading the live network", async () => {
  const result = await runWebSearch(
    null,
    "الدولار بكام النهاردة في مصر؟",
    "day",
    {},
    {},
    undefined as unknown as typeof fetch,
  );
  assertEquals(result.provider, null);
  assertEquals(result.results.length, 0);
  // Every provider in the chain has to refuse, not just the last one: a `some` here passed while the
  // first provider still fell through to the global fetch and answered with a network error instead.
  assertEquals(
    result.attempts.every((attempt) => attempt.includes("needs an injected fetchImpl")),
    true,
    result.attempts.join(","),
  );
});

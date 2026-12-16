import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runWebSearch, SEARCH_TIME_RANGES, windowDaysForRange } from "./tavily.ts";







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




Deno.test("the news request asks the provider for news, a day window and dates", async () => {
  const original = globalThis.fetch;
  const bodies: Array<Record<string, unknown>> = [];
  globalThis.fetch = ((_input: string | URL | Request, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
    return Promise.resolve(new Response(JSON.stringify({ answer: "x", results: [{ title: "t", url: "https://www.theverge.com/a", content: "c", published_date: "2026-12-10" }] }), { status: 200 }));
  }) as typeof fetch;
  try {
    await runWebSearch("key", "أخبار التقنية", "day", { news: true, domains: ["example.com"], windowDays: 1 });
    const body = bodies[0];
    assertEquals(body.topic, "news");
    assertEquals(body.search_depth, "advanced");
    assertEquals(body.time_range, "day");
    assertEquals(body.include_published_date, true);
    assertEquals(body.filter_by_published_date, true);
    assertEquals(body.include_domains, ["example.com"]);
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

Deno.test("the search path reads a date by the same rule the price path does", async () => {
  // One reader for both paths. Measured as a risk before it was a defect: two readers on the same provider
  // shape would let one page carry two dates, and a date is a fact the answer may state.
  const { parsePublishedDate } = await import("./source_date_parse.ts");
  // A fresh Response per call: a body can be read once, and the chain retries the same provider.
  const answer = (published: unknown) => () => Promise.resolve(new Response(JSON.stringify({
    results: [{ title: "t", url: "https://www.theverge.com/a", content: "c", published_date: published }],
  }), { status: 200 }));
  const read = async (published: unknown) => {
    const result = await runWebSearch("k", "q", null, {}, {}, answer(published) as never);
    return result.results[0]?.published_date ?? null;
  };
  assertEquals(await read("2026-12-07T02:08:00Z"), "2026-12-07");
  assertEquals(await read("Wed, 09 Dec 2026 04:45:20 GMT"), "2026-12-09");
  assertEquals(await read("2026"), null);
  assertEquals(await read("Dec 2026"), null);
  assertEquals(await read("16 Dec"), null);
  assertEquals(await read("2026-02-31"), null);
  assertEquals(await read("2026-12-16extra"), null);
  // And the same input gives the same answer through the price path's reader.
  for (const value of ["2026-12-07T02:08:00Z", "Wed, 09 Dec 2026 04:45:20 GMT", "2026", "2026-02-31"]) {
    assertEquals(await read(value), parsePublishedDate(value), `the two readers disagree on ${value}`);
  }
});

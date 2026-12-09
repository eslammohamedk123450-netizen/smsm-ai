// Research family. What is proven here: a refusal is a sentence with no vendor name in it, the
// answer carries at least two links, every link is a page that was actually opened in this run, and
// a link the model wrote itself never reaches the person.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runSkill } from "../runner.ts";
import { stubCtx } from "./_stub.ts";

const PAGE_A = `<html><head><title>أسعار الذهب اليوم</title></head><body>
<h1>الذهب يسجل أعلى مستوى في شهر</h1>
<p>ارتفع سعر الذهب اليوم بنسبة اثنين في المية مع تراجع الدولار في الأسواق العالمية، وسجل المعدن الأصفر أعلى مستوى له خلال الشهر الحالي مع إقبال المستثمرين على الملاذات الآمنة بعد بيانات التضخم الأخيرة التي جاءت أعلى من التوقعات.</p>
</body></html>`;

const PAGE_B = `<html><head><title>تقرير المعادن</title></head><body>
<h1>طلب قوي على الذهب من المستثمرين</h1>
<p>سجل سعر الذهب ارتفاعا جديدا وسط طلب قوي من المستثمرين على المعدن الأصفر، وقال محللون إن البيانات الاقتصادية الأخيرة دفعت الأسواق لتعديل توقعاتها بشأن أسعار الفائدة، وهو ما انعكس مباشرة على أسعار المعادن النفيسة في التعاملات الصباحية.</p>
</body></html>`;

/** Answers the search call and the page reads; anything else is a 404. */
function stubWeb(options: { hits: Array<{ title: string; url: string }>; pages?: Record<string, string> }) {
  const seen: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: any) => {
    const url = String(typeof input === "string" ? input : input.url ?? input);
    seen.push(url);
    if (url.includes("api.tavily.com")) {
      return new Response(JSON.stringify({ results: options.hits.map((hit) => ({ ...hit, content: "ملخص من نتيجة البحث" })) }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    const page = (options.pages ?? {})[url];
    if (page) return new Response(page, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { seen, restore: () => { globalThis.fetch = original; } };
}

async function withKey<T>(run: () => Promise<T>): Promise<T> {
  const previous = Deno.env.get("TAVILY_API_KEY");
  Deno.env.set("TAVILY_API_KEY", "test-only-not-a-real-key");
  try {
    return await run();
  } finally {
    if (previous === undefined) Deno.env.delete("TAVILY_API_KEY");
    else Deno.env.set("TAVILY_API_KEY", previous);
  }
}

Deno.test("research.deep_search: an empty query is refused", async () => {
  const { ctx } = stubCtx();
  const result = await runSkill("research.deep_search", { query: "  " }, ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "no_query");
});

Deno.test("research.deep_search: without a search key it refuses and says no sources were invented", async () => {
  const hadKey = Deno.env.get("TAVILY_API_KEY");
  Deno.env.delete("TAVILY_API_KEY");
  try {
    const { ctx, capture } = stubCtx();
    const result = await runSkill("research.deep_search", { query: "أسعار الذهب اليوم في مصر" }, ctx);
    assertEquals(result.ok, false);
    assertEquals(result.refused, "provider_key_missing");
    assertEquals(result.text.includes("مفتاح"), true);
    assertEquals(result.text.includes("ما بحثتش"), true);
    // The person is told what to do; which vendor answers the search is our business.
    assertEquals(/tavily|firecrawl|openai|gemini|claude|groq|deepseek/i.test(result.text), false, `a vendor name reached the person: ${result.text}`);
    assertEquals(capture.calls, 0, "the model answered a research question with no sources");
  } finally {
    if (hadKey !== undefined) Deno.env.set("TAVILY_API_KEY", hadKey);
  }
});

Deno.test("research.deep_search: two pages that opened are the only links in the answer", async () => {
  const web = stubWeb({
    hits: [{ title: "أسعار الذهب اليوم", url: "https://example.com/a" }, { title: "تقرير المعادن", url: "https://example.com/b" }],
    pages: { "https://example.com/a": PAGE_A, "https://example.com/b": PAGE_B },
  });
  try {
    const { ctx } = stubCtx("ارتفع الذهب مع تراجع الدولار [1]. وطلب المستثمرين زاد [2]. شوف كمان https://made-up.example/x");
    const result = await withKey(() => runSkill("research.deep_search", { query: "أسعار الذهب النهاردة" }, ctx));
    assertEquals(result.ok, true, result.text);
    assert(result.text.includes("[1]"), result.text);
    assert(result.text.includes("[2]"), result.text);
    assert(result.text.includes("](https://example.com/a)"), result.text);
    assert(result.text.includes("](https://example.com/b)"), result.text);
    assert(result.text.includes("المصادر:"), result.text);
    assertEquals(result.text.includes("made-up.example"), false, "the model's own link reached the person");
    // Exactly the two pages that opened: no search-result URL, no invented one.
    const links = [...result.text.matchAll(/\((https?:\/\/[^)]+)\)/gu)].map((match) => match[1]);
    assertEquals(links, ["https://example.com/a", "https://example.com/b"]);
    assert(web.seen.includes("https://example.com/a") && web.seen.includes("https://example.com/b"), "a cited page was never fetched");
    assertEquals((result.data as any).sources, ["https://example.com/a", "https://example.com/b"]);
  } finally {
    web.restore();
  }
});

Deno.test("research.deep_search: a page that did not open is never cited, and one page is not enough", async () => {
  const web = stubWeb({
    hits: [
      { title: "أسعار الذهب اليوم", url: "https://example.com/a" },
      { title: "تقرير المعادن", url: "https://example.com/b" },
      { title: "صفحة مش موجودة", url: "https://example.com/missing" },
    ],
    pages: { "https://example.com/a": PAGE_A },
  });
  try {
    const { ctx, capture } = stubCtx("الذهب ارتفع [1].");
    const result = await withKey(() => runSkill("research.deep_search", { query: "أسعار الذهب النهاردة" }, ctx));
    assertEquals(result.ok, false);
    assertEquals(result.refused, "sources_unreadable");
    assert(result.text.includes("ما اخترعتش مصادر"));
    assertEquals(capture.calls, 0, "an answer was written with fewer than two readable sources");
  } finally {
    web.restore();
  }
});

Deno.test("research.deep_search: an answer that cites a source it did not read is refused", async () => {
  const web = stubWeb({
    hits: [{ title: "أسعار الذهب اليوم", url: "https://example.com/a" }, { title: "تقرير المعادن", url: "https://example.com/b" }],
    pages: { "https://example.com/a": PAGE_A, "https://example.com/b": PAGE_B },
  });
  try {
    const { ctx } = stubCtx("الذهب ارتفع [1]، والفضة كمان [4].");
    const result = await withKey(() => runSkill("research.deep_search", { query: "أسعار الذهب النهاردة" }, ctx));
    assertEquals(result.ok, false);
    assertEquals(result.refused, "answer_cited_unread_source");
  } finally {
    web.restore();
  }
});

Deno.test("research.deep_search: an answer that leans on one page is refused, not published as sourced", async () => {
  const web = stubWeb({
    hits: [{ title: "أسعار الذهب اليوم", url: "https://example.com/a" }, { title: "تقرير المعادن", url: "https://example.com/b" }],
    pages: { "https://example.com/a": PAGE_A, "https://example.com/b": PAGE_B },
  });
  try {
    const { ctx } = stubCtx("الذهب ارتفع مع تراجع الدولار [1].");
    const result = await withKey(() => runSkill("research.deep_search", { query: "أسعار الذهب النهاردة" }, ctx));
    assertEquals(result.ok, false);
    assertEquals(result.refused, "answer_not_sourced");
  } finally {
    web.restore();
  }
});

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildEgyptGrounding, priceIn, priceSearchQuery } from "./egypt_grounding.ts";

// A price answer is a number and the page it came from, or an honest "I found no live price" that
// says what was searched. These pin both, and the rule between them: a search snippet is not a
// source, and a newspaper named in one is not a price.

function fakeFetch(routes: { tavily: unknown; pages: Record<string, string>; seen?: string[] }) {
  return (input: string, init?: Record<string, unknown>): Promise<Response> => {
    const url = String(input);
    routes.seen?.push(init?.body ? String(init.body) : url);
    if (url.includes("api.tavily.com")) {
      return Promise.resolve(new Response(JSON.stringify(routes.tavily), { status: 200 }));
    }
    const page = Object.entries(routes.pages).find(([key]) => url.includes(key));
    if (!page) return Promise.resolve(new Response("not found", { status: 404 }));
    return Promise.resolve(new Response(page[1], { status: 200 }));
  };
}

const NOW = new Date("2026-12-15T21:00:00Z");
const ASK = "بكام الآيفون 17 في مصر؟";

Deno.test("a number with a currency beside it is a price; a sentence without one is not", () => {
  assertEquals(priceIn("سعر الآيفون 17 برو 45,000 جنيه في مصر"), "45,000");
  assertEquals(priceIn("يبدأ من ٤٥٬٠٠٠ جنيه"), "45,000");
  assertEquals(priceIn("السعر 1200 EGP"), "1200");
  assertEquals(priceIn("الخبر بيتكلم عن الآيفون الجديد ومميزاته"), null);
});

Deno.test("the search query carries the two facts his words do not: Egypt and the year", () => {
  const query = priceSearchQuery(ASK, NOW);
  assert(query.includes("مصر"), query);
  assert(query.includes("2026"), query);
  assert(query.includes("الآيفون"), query);
  // A question that already says Egypt does not say it twice.
  assertEquals(priceSearchQuery("سعر الآيفون في مصر", NOW).match(/مصر/gu)?.length, 1);
});

Deno.test("a snippet with no number is not a price: the page behind it is read instead", async () => {
  const seen: string[] = [];
  const fetchImpl = fakeFetch({
    seen,
    tavily: {
      results: [
        { title: "صحيفة الخليج — الآيفون 17", url: "https://gulf.example/iphone17", content: "الآيفون 17 الجديد وصل الأسواق ومميزاته كذا" },
      ],
    },
    pages: {
      "gulf.example": "<html><body><p>سعر الآيفون 17 برو في مصر 45,000 جنيه</p></body></html>",
    },
  });
  const grounding = await buildEgyptGrounding({ text: ASK, tavilyKey: "k", now: NOW, fetchImpl });
  assert(grounding, "the price block is built");
  assert(grounding!.block.includes("45,000"), grounding!.block);
  assert(grounding!.block.includes("https://gulf.example/iphone17"), grounding!.block);
  assert(seen.some((entry) => entry.includes("gulf.example")), "the page was opened");
});

Deno.test("every price line carries the URL it came from", async () => {
  const fetchImpl = fakeFetch({
    tavily: {
      results: [
        { title: "موقع أ", url: "https://a.example/x", content: "السعر 30,000 جنيه" },
        { title: "موقع ب", url: "https://b.example/y", content: "السعر 32,000 جنيه" },
      ],
    },
    pages: {},
  });
  const grounding = await buildEgyptGrounding({ text: ASK, tavilyKey: "k", now: NOW, fetchImpl });
  const lines = grounding!.block.split("\n").filter((line) => /^\d\./u.test(line));
  assertEquals(lines.length, 2);
  for (const line of lines) assert(/https:\/\/[ab]\.example/u.test(line), line);
  assertEquals(grounding!.sources, ["https://a.example/x", "https://b.example/y"]);
});

Deno.test("when nothing carries a number the block says so, names the query, and offers no source", async () => {
  const fetchImpl = fakeFetch({
    tavily: {
      results: [
        { title: "صحيفة الخليج — الآيفون 17", url: "https://gulf.example/iphone17", content: "الآيفون 17 وصل الأسواق" },
      ],
    },
    pages: { "gulf.example": "<html><body><p>الآيفون 17 وصل الأسواق ومميزاته كتير</p></body></html>" },
  });
  const grounding = await buildEgyptGrounding({ text: ASK, tavilyKey: "k", now: NOW, fetchImpl });
  assert(grounding, "a block is still built");
  assert(grounding!.block.includes("مفيش رقم سعر ظاهر"), grounding!.block);
  assert(grounding!.block.includes("بحثت عن"), grounding!.block);
  assert(!/^\d\./mu.test(grounding!.block), "no numbered source line is offered");
  assert(!grounding!.block.includes("جنيه —"), "no price line is offered");
});

Deno.test("a price search that returns nothing still builds a block, and it forbids a number", async () => {
  // This used to assert `null`, and that assertion encoded the defect: with no block the turn fell
  // through to the general search and answered a price question with five old links and no number.
  // Measured on the live door, 16 Dec. The block now exists and says only that no live price could be
  // reached - which claims nothing about a search, because whether the key was missing, the provider
  // failed, or it returned nothing, the sentence is the same and true.
  const fetchImpl = fakeFetch({ tavily: { results: [] }, pages: {} });
  const grounding = await buildEgyptGrounding({ text: ASK, tavilyKey: "k", now: NOW, fetchImpl });
  assert(grounding, "the block is built");
  assertEquals(grounding!.kind, "price");
  assertEquals(grounding!.rows, []);
  assert(grounding!.block.includes("معرفتش أوصل لسعر حي دلوقتي"), grounding!.block);
  assert(!/^\d\./mu.test(grounding!.block), "no numbered price line is offered");
});

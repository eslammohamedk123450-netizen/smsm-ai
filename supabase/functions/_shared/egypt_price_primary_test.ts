import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildEgyptGrounding, classifyPriceSource, isPrimaryPriceSource } from "./egypt_grounding.ts";

// A price answer's range sentence is a statement about the market, and a market is only described by
// pages that publish prices. These pin the gate: the sentence that reports a difference between two
// numbers exists only when at least one of those numbers came from a page a person would accept.
//
// The failure they were written from, on the live build on 16 Dec: «بكام الآيفون 17 في مصر النهاردة؟»
// answered with a range between aboutmsr (a price aggregator) and alibaba (a marketplace). Both pages
// carried a number, neither published a price, and the block's only filter was a social-video regex, so
// the range instruction fired and the model wrote the sentence it was told to write.

function fakeFetch(routes: { tavily: unknown; pages?: Record<string, string> }) {
  return (input: string): Promise<Response> => {
    const url = String(input);
    if (url.includes("api.tavily.com")) {
      return Promise.resolve(new Response(JSON.stringify(routes.tavily), { status: 200 }));
    }
    const page = Object.entries(routes.pages ?? {}).find(([key]) => url.includes(key));
    if (!page) return Promise.resolve(new Response("not found", { status: 404 }));
    return Promise.resolve(new Response(page[1], { status: 200 }));
  };
}

const NOW = new Date("2026-12-16T09:00:00Z");
const ASK = "بكام الآيفون 17 في مصر النهاردة؟";
const RANGE_SENTENCE = "اذكر المدى";
const HONEST = "مفيش سعر أقدر أنقله";

Deno.test("a price page is classified by whether a person would take a price from it", () => {
  assertEquals(classifyPriceSource("https://www.facebook.com/somebranch/posts/1"), "social");
  assertEquals(classifyPriceSource("https://www.amazon.eg/dp/B0"), "marketplace");
  assertEquals(classifyPriceSource("https://www.alibaba.com/product/1"), "marketplace");
  assertEquals(classifyPriceSource("https://aboutmsr.com/iphone-17-price"), "aggregator");
  assertEquals(classifyPriceSource("https://www.youm7.com/story/1"), "news");
  assertEquals(classifyPriceSource("https://www.capmas.gov.eg/price"), "official");
  // A shop's own page, a manufacturer's page, a site nobody has classified: not refused, not guessed at.
  assertEquals(classifyPriceSource("https://www.apple.com/eg/iphone-17/"), "unknown");
  assertEquals(classifyPriceSource("https://www.btech.com/p/1"), "unknown");
  assertEquals(classifyPriceSource("not a url"), "unknown");
  assert(isPrimaryPriceSource("https://www.apple.com/eg/iphone-17/"), "an ordinary page is usable");
  assert(!isPrimaryPriceSource("https://aboutmsr.com/x"), "an aggregator is not");
  assert(!isPrimaryPriceSource("https://www.alibaba.com/product/1"), "a marketplace is not");
});

Deno.test("when every number came from an aggregator or a marketplace, the range sentence is not offered", async () => {
  const fetchImpl = fakeFetch({
    tavily: {
      results: [
        { title: "آيفون 17 بكام — aboutmsr", url: "https://aboutmsr.com/iphone-17-price", content: "سعر الآيفون 17 برو 45,000 جنيه" },
        { title: "iPhone 17 — Alibaba", url: "https://www.alibaba.com/product/17", content: "سعر الآيفون 17 52,000 جنيه" },
      ],
    },
  });
  const grounding = await buildEgyptGrounding({ text: ASK, tavilyKey: "k", now: NOW, fetchImpl });
  assert(grounding, "a block is built, because a search did happen");
  assert(!grounding!.block.includes(RANGE_SENTENCE), grounding!.block);
  assert(grounding!.block.includes(HONEST), grounding!.block);
  assert(grounding!.block.includes("بحثت عن"), grounding!.block);
  assert(!/^\d\./mu.test(grounding!.block), "no numbered price line is offered");
  assertEquals(grounding!.figures ?? [], []);
  // The classes are for the log, not for her sentence: one clause, no parentheses, no list of kinds.
  assert(!grounding!.block.includes("(مجمّعة"), "the reason stays short");
  assertEquals(grounding!.rejected?.map((entry) => entry.kind).sort(), ["aggregator", "marketplace"]);
});

Deno.test("one outlet and one aggregator: the outlet's number is offered, the aggregator's is not", async () => {
  const fetchImpl = fakeFetch({
    tavily: {
      results: [
        { title: "سعر الآيفون 17 في مصر — اليوم السابع", url: "https://www.youm7.com/story/1", content: "سعر الآيفون 17 برو 45,000 جنيه" },
        { title: "آيفون 17 — aboutmsr", url: "https://aboutmsr.com/iphone-17-price", content: "سعر الآيفون 17 39,000 جنيه" },
      ],
    },
  });
  const grounding = await buildEgyptGrounding({ text: ASK, tavilyKey: "k", now: NOW, fetchImpl });
  assert(grounding, "a block is built");
  const block = grounding!.block;
  // One primary number is not a range, and a marketplace's number cannot make one.
  assert(!block.includes(RANGE_SENTENCE), block);
  assert(block.includes("متعملهاش مدى"), block);
  // The outlet's line is the only price line she is given: the aggregator's number is not offered with a
  // label, because a label is not a refusal.
  const lines = block.split("\n").filter((line) => /^\d\./u.test(line));
  assertEquals(lines.length, 1);
  assert(lines[0].includes("youm7.com"), lines[0]);
  assert(lines[0].includes("45,000"), lines[0]);
  assert(!block.includes("39,000"), block);
  assert(!block.includes("aboutmsr"), block);
  assertEquals(grounding!.rejected?.map((entry) => entry.kind), ["aggregator"]);
});

Deno.test("a single number from a marketplace is not offered with a caveat, it is refused", async () => {
  // Measured on v446: «آيفون 17 برو ماكس بـ 106,666 جنيه حسب electronics.alibaba.com (مش مصدر أساسي: ...)».
  // The label was there and the number was still the answer, which is the worst of the three modes.
  const fetchImpl = fakeFetch({
    tavily: {
      results: [
        { title: "iPhone 17 Pro Max", url: "https://electronics.alibaba.com/product/17", content: "السعر 106,666 جنيه" },
      ],
    },
  });
  const grounding = await buildEgyptGrounding({ text: ASK, tavilyKey: "k", now: NOW, fetchImpl });
  assert(grounding, "a block is built, because a search did happen");
  assert(grounding!.block.includes(HONEST), grounding!.block);
  assert(!grounding!.block.includes("106,666"), grounding!.block);
  assert(!grounding!.block.includes("alibaba"), grounding!.block);
  assertEquals(grounding!.rejected?.map((entry) => entry.kind), ["marketplace"]);
});

Deno.test("two outlets that disagree are a range, and the range sentence is allowed", async () => {
  const fetchImpl = fakeFetch({
    tavily: {
      results: [
        { title: "سعر الآيفون 17 — اليوم السابع", url: "https://www.youm7.com/story/1", content: "سعر الآيفون 17 برو 45,000 جنيه" },
        { title: "أسعار الآيفون 17 — مصراوي", url: "https://www.masrawy.com/story/2", content: "سعر الآيفون 17 برو 47,000 جنيه" },
      ],
    },
  });
  const grounding = await buildEgyptGrounding({ text: ASK, tavilyKey: "k", now: NOW, fetchImpl });
  assert(grounding, "a block is built");
  assert(grounding!.block.includes(RANGE_SENTENCE), grounding!.block);
  assertEquals(grounding!.figures?.length, 2);
});

Deno.test("an official page is a primary source: a number on it may be quoted", async () => {
  const fetchImpl = fakeFetch({
    tavily: {
      results: [
        { title: "بيان رسمي", url: "https://www.capmas.gov.eg/price", content: "السعر الرسمي 45,000 جنيه" },
      ],
    },
  });
  const grounding = await buildEgyptGrounding({ text: ASK, tavilyKey: "k", now: NOW, fetchImpl });
  assert(grounding, "a block is built");
  assert(!grounding!.block.includes(HONEST), grounding!.block);
  assertEquals(grounding!.figures, [{ value: "45,000", url: "https://www.capmas.gov.eg/price" }]);
});

Deno.test("a social or video page is not a price: it is dropped before any block is built", async () => {
  const fetchImpl = fakeFetch({
    tavily: {
      results: [
        { title: "مراجعة الآيفون 17", url: "https://www.youtube.com/watch?v=1", content: "سعر الآيفون 17 45,000 جنيه" },
      ],
    },
  });
  // The search filter drops it, so nothing priced is left. The block still exists and says no live price
  // could be reached - the assertion used to be `null`, which is what let the turn fall through to the
  // general search and answer with old links.
  const grounding = await buildEgyptGrounding({ text: ASK, tavilyKey: "k", now: NOW, fetchImpl });
  assert(grounding, "the honest block is built");
  assertEquals(grounding!.rows, []);
  assert(grounding!.block.includes("معرفتش أوصل لسعر حي دلوقتي"), grounding!.block);
  assert(!grounding!.block.includes("youtube"), grounding!.block);
});

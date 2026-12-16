import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  classifySource,
  dateClause,
  hostOf,
  labelledSearchBlock,
  rankSources,
  sourceLabel,
} from "./source_quality.ts";

// What a row is, and in what order a person accepts it. Every decision here is a fact about a host or a
// date on the page - nothing reads his sentence, so nothing here stops working when the phrasing, the
// dialect or the language changes.

const TODAY = "2026-12-16";

Deno.test("a host is a fact: the classifier reads the domain, not the headline", () => {
  assertEquals(classifySource({ title: "أي عنوان خالص", url: "https://www.facebook.com/x/posts/1" }), "social");
  assertEquals(classifySource({ title: "any title at all", url: "https://x.com/someone/status/1" }), "social");
  assertEquals(classifySource({ title: "Italy leaders", url: "https://www.allworldleaders.com/leaders/italy" }), "reference");
  assertEquals(classifySource({ title: "Mario Draghi", url: "https://en.wikipedia.org/wiki/Mario_Draghi" }), "reference");
  assertEquals(classifySource({ title: "بيان", url: "https://www.cbe.org.eg/ar/x" }), "official");
  assertEquals(classifySource({ title: "خبر", url: "https://www.youm7.com/story/1" }), "news");
  assertEquals(classifySource({ title: "a shop page", url: "https://www.btech.com/p/1" }), "unknown");
  assertEquals(classifySource({ title: "no url" }), "unknown");
  assertEquals(hostOf("https://www.Youm7.com/x"), "youm7.com");
});

Deno.test("an events notice is not a news item, whatever outlet hosts it", () => {
  assertEquals(classifySource({ title: "ندوة بجامعة القاهرة عن الذكاء الاصطناعي", url: "https://www.elbalad.news/1" }), "notice");
  assertEquals(sourceLabel("notice"), "إعلان فعالية، مش خبر");
  // The same outlet reporting something is still news.
  assertEquals(classifySource({ title: "وزير يفتتح مركز بيانات", url: "https://www.elbalad.news/2" }), "news");
});

Deno.test("the order is what a person accepts, and the provider's order survives inside a class", () => {
  const rows = [
    { title: "a", url: "https://www.facebook.com/x/posts/1", published_date: "2026-12-16" },
    { title: "b", url: "https://www.youm7.com/story/3", published_date: "2026-12-15" },
    { title: "c", url: "https://www.capmas.gov.eg/ai", published_date: "2026-12-14" },
    { title: "d", url: "https://www.someblog.example/ai", published_date: "2026-12-13" },
    { title: "e", url: "https://www.masrawy.com/story/4", published_date: "2026-12-12" },
  ];
  const ranked = rankSources(rows);
  assertEquals(ranked.map((row) => row.kind), ["official", "news", "news", "unknown", "social"]);
  // Two outlets keep the order they arrived in.
  assertEquals(ranked[1].row.url, "https://www.youm7.com/story/3");
  assertEquals(ranked[2].row.url, "https://www.masrawy.com/story/4");
});

Deno.test("the date sentence compares two facts: the newest date on the rows, and his own date", () => {
  const clause = dateClause("2026-12-14", TODAY);
  assert(clause.includes("2026-12-14"), clause);
  assert(clause.includes("مش النهاردة"), clause);
  // Today's date needs no caveat; an undated pile is said out loud rather than called today's.
  assertEquals(dateClause(TODAY, TODAY), "");
  assert(dateClause("", TODAY).length > 0, dateClause("", TODAY));
});

Deno.test("the block carries the labels, the links, and the date sentence only when a day was asked for", () => {
  const rows = [
    { title: "ندوة عن الذكاء الاصطناعي", url: "https://www.elbalad.news/1", published_date: "2026-12-15" },
    { title: "أخبار الذكاء الاصطناعي في مصر", url: "https://www.youm7.com/story/4", published_date: "2026-12-14" },
  ];
  const day = labelledSearchBlock(rows, { today: TODAY, dayWindow: true });
  assertEquals(day.newest, "2026-12-15");
  assertEquals(day.kinds, ["news", "notice"]);
  assert(day.block.includes("https://www.youm7.com/story/4"), day.block);
  assert(day.block.includes("[إعلان فعالية، مش خبر]"), day.block);
  assert(day.block.includes("أحدث مصدر عندي بتاريخ 2026-12-15، مش النهاردة."), day.block);

  // No day window asked for: no date sentence at all, the labels stay.
  const open = labelledSearchBlock(rows, { today: TODAY });
  assert(!open.block.includes("مش النهاردة"), open.block);
  assert(open.block.includes("[إعلان فعالية، مش خبر]"), open.block);
});

Deno.test("an undated row says so, and the block stops at five rows", () => {
  const rows = Array.from({ length: 8 }, (_, index) => ({ title: `row ${index}`, url: `https://www.youm7.com/story/${index}` }));
  const { block } = labelledSearchBlock(rows, { today: TODAY, dayWindow: true });
  assertEquals(block.split("\n").filter((line) => /^\d\./u.test(line)).length, 5);
  assert(block.includes("من غير تاريخ"), block);
});

Deno.test("the block survives the loop's 6000-character slice, with the provider's summary long", async () => {
  // The measured failure this pins: on v446 a gold and a dollar answer printed empty brackets -
  // «حسب الأسبوع ()», «حسب موقع Pricetoday ()» - because the loop hands the model its tool result through
  // a 6000-character slice and the provider's own summary was 5900 of them. With the block last, every
  // URL was cut away. The tool now sends the block first and the summary short, and this holds it there.
  const { toolDataMessage } = await import("./direct_loop.ts");
  const { searchToolData } = await import("./direct_loop_tools.ts");
  const rows = [
    { title: "سعر الذهب اليوم في مصر", url: "https://www.youm7.com/story/1", content: "عيار 21 بـ 4,150 جنيه", published_date: "2026-12-15" },
    { title: "Gold price Egypt", url: "https://www.pricetoday.com/eg/gold", content: "21k 4,200 EGP", published_date: "2026-12-15" },
  ];
  const labelled = labelledSearchBlock(rows, { today: TODAY, dayWindow: true });
  const longSummary = "أسعار الذهب في مصر اليوم: عيار 21 حوالي 4,150 جنيه. ".repeat(120);
  // The tool's own function, not a copy of its shape: a test that built its own object would stay green
  // while the tool reverted to putting the block last.
  const data = searchToolData({
    query: "سعر الذهب النهاردة",
    answer: longSummary,
    results: rows.map((row) => ({ title: row.title, url: row.url, excerpt: row.content, published: row.published_date })),
    block: labelled.block,
    newest: labelled.newest,
  });
  const message = toolDataMessage("web.search", { ok: true, data });
  assert(message.length <= 6200, `the message stays inside the slice: ${message.length}`);
  assert(message.includes("https://www.youm7.com/story/1"), "the outlet's link survives");
  assert(message.includes("https://www.pricetoday.com/eg/gold"), "the second link survives");
  assert(message.includes("أحدث مصدر عندي بتاريخ"), "the date sentence survives");
});

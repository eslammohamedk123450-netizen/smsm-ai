import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { applySourcePolicy, figureDateClause, isEgyptianHost, SOURCES_WITHOUT_FIGURE_LINE, subjectOf, type PolicyRow } from "./source_policy.ts";

// The measurement this file exists for: v594, «سعر iPhone 17 Pro 256 جيجا في مصر». The query was right.
// The five rows were a classifieds listing, an article about an iOS update, an Instagram page, and two
// Vietnamese pages. The reviewer read a listing's asking price as the phone's price and "17" out of an
// iOS version as a figure. A better query does not touch any of that.

const V594_ROWS: PolicyRow[] = [
  { url: "https://eg.opensooq.com/ar/ads/iphone-17-pro", title: "آيفون 17 برو 256", text: "2,082,176 جنيه" },
  { url: "https://mobi3araby.com/article/ios-27-3", title: "تحديث iOS 27.3", text: "iOS 17 إي" },
  { url: "https://www.instagram.com/p/Cxyz/", title: "صفحة إنستجرام" },
  { url: "https://www.chotot.com/mua-ban/dien-thoai", title: "iPhone 17 Pro", text: "65,500 جنيه" },
  { url: "https://www.chotot.com/tp-hcm/dien-thoai", title: "iPhone 17 Pro 256GB", text: "65,500 جنيه" },
];

Deno.test("the five rows from v594: none of them is a source for a phone price in Egypt", () => {
  // Rewritten 19 Dec on the owner's instruction: a row whose snippet carries no currency figure is not
  // proof the page has none. It ranks last instead of being removed, so the property this test guards
  // is unchanged - none of these five may be the source of a phone price - while the row survives.
  const { kept, dropped } = applySourcePolicy(V594_ROWS, { subject: "price" });
  const why = Object.fromEntries(dropped.map((entry) => [entry.row.url, entry.why]));
  assertEquals(why["https://eg.opensooq.com/ar/ads/iphone-17-pro"], "إعلان مبيعات: الرقم سعر بائع مش سعر سوق");
  assertEquals(why["https://www.instagram.com/p/Cxyz/"], "صفحة سوشيال: مش مصدر لرقم");
  // Changed 21 Dec with the owner's rule that absence from the Egyptian list is not evidence of a
  // foreign market: this row is still refused on a price question, and it is refused as uncertain
  // rather than called foreign, because nothing in it names another market.
  assertEquals(why["https://www.chotot.com/mua-ban/dien-thoai"], "مش متأكد إنه مصري، ومفيش في المقتطف دليل مصري: بيتشال");
  const figureless = kept.find((entry) => entry.row.url === "https://mobi3araby.com/article/ios-27-3");
  assertEquals(figureless !== undefined, true, "the Egyptian row with no figure in its snippet was removed, not ranked last");
  assertEquals(figureless?.rank, 9, "a figureless price row must rank behind every row that carries a figure");
  assertEquals(kept.every((entry) => entry.rank === 9), true, "a dropped-by-policy row is still ranked above it");
  assertEquals(dropped.length, 4);
});

Deno.test("preferred moves forward and does not exclude: the Central Bank first, the paper still kept", () => {
  const rows: PolicyRow[] = [
    { url: "https://www.youm7.com/story/1", title: "سعر الدولار", published: "2026-12-18" },
    { url: "https://www.cbe.org.eg/en/economic-research/statistics/exchange-rates", title: "Exchange Rates", pageDate: "2026-12-17" },
  ];
  const { kept } = applySourcePolicy(rows, { subject: "price" });
  assertEquals(kept.length, 2);
  assertEquals(kept[0].row.url, "https://www.cbe.org.eg/en/economic-research/statistics/exchange-rates");
  assertEquals(kept[0].why, "مصدر مفضّل — البنك المركزي: سعر الدولار بتاريخه");
  assertEquals(kept[1].row.url, "https://www.youm7.com/story/1");
});

Deno.test("a classifieds listing is dropped whatever else it carries", () => {
  const { dropped } = applySourcePolicy([{ url: "https://www.dubizzle.com.eg/ar/ads/1", text: "500,000 جنيه" }], { subject: "price" });
  assertEquals(dropped.length, 1);
  assertEquals(dropped[0].why, "إعلان مبيعات: الرقم سعر بائع مش سعر سوق");
});

Deno.test("a question about Egypt keeps a foreign page and ranks the Egyptian one ahead of it", () => {
  // The measured defect, 20 Dec: five turns on a local subject came back `kept=0 dropped=5`, every row
  // refused for being foreign, so the answer had no source at all. The owner's ruling is that an
  // Egyptian source is a priority, not a condition - the row to refuse is the unreliable one.
  const rows: PolicyRow[] = [
    { url: "https://www.bbc.com/news/world-middle-east-1", published: "2026-12-18" },
    { url: "https://www.youm7.com/story/9", published: "2026-12-18" },
  ];
  const { kept, dropped } = applySourcePolicy(rows, { subject: "local" });
  assertEquals(dropped.length, 0, "a foreign page is not refused on a local question");
  assertEquals(kept.length, 2);
  assertEquals(kept[0].row.url, "https://www.youm7.com/story/9", "the Egyptian page reads first");
  assertEquals(kept[1].row.url, "https://www.bbc.com/news/world-middle-east-1");
});

Deno.test("a foreign page is kept for a news question and dropped for a price question", () => {
  const rows: PolicyRow[] = [{ url: "https://www.bbc.com/news/technology-1", published: "2026-12-18" }];
  assertEquals(applySourcePolicy(rows, { subject: "news" }).kept.length, 1);
  assertEquals(applySourcePolicy(rows, { subject: "price" }).dropped[0].why, "مش متأكد إنه مصري، ومفيش في المقتطف دليل مصري: بيتشال");
});

Deno.test("the date says where it came from, so the answer cannot call an index date the page's", () => {
  const { kept } = applySourcePolicy([
    { url: "https://www.youm7.com/story/1", published: "2026-12-18" },
    { url: "https://www.youm7.com/story/2", pageDate: "2026-12-18" },
    { url: "https://www.youm7.com/story/3" },
  ], { subject: "price" });
  const byUrl = Object.fromEntries(kept.map((entry) => [entry.row.url, entry]));
  assertEquals(byUrl["https://www.youm7.com/story/1"].dateSource, "index");
  assertEquals(byUrl["https://www.youm7.com/story/2"].dateSource, "page");
  assertEquals(byUrl["https://www.youm7.com/story/3"].dateSource, "none");
  assertEquals(byUrl["https://www.youm7.com/story/2"].rank, 2);
});

Deno.test("an official page with an old date is a source, and its date is what stops it being today's", () => {
  // "Official is not current" is the window's rule; the policy's job is to keep the date attached and
  // visible so the window has something to compare against.
  const { kept } = applySourcePolicy([
    { url: "https://www.cbe.org.eg/en/economic-research/statistics/exchange-rates", pageDate: "2026-12-17" },
  ], { subject: "price" });
  assertEquals(kept.length, 1);
  assertEquals(kept[0].dateSource, "page");
  assertEquals(kept[0].row.pageDate, "2026-12-17");
});

Deno.test("an Egyptian host is recognised with and without the .eg suffix", () => {
  assertEquals(isEgyptianHost("amazon.eg"), true);
  assertEquals(isEgyptianHost("eshop.vodafone.com.eg"), true);
  assertEquals(isEgyptianHost("masrawy.com"), true);
  assertEquals(isEgyptianHost("www.masrawy.com"), true, "a www prefix does not make an Egyptian host foreign");
  assertEquals(isEgyptianHost("chotot.com"), false);
  assertEquals(isEgyptianHost("bbc.com"), false);
});

Deno.test("a price row that carries a currency figure ranks ahead of one that does not, and neither is dropped", () => {
  const { kept, dropped } = applySourcePolicy([
    { url: "https://www.youm7.com/story/1", text: "السعر 52,000 جنيه", published: "2026-12-18" },
    { url: "https://www.youm7.com/story/2", text: "الإصدار الجديد نزل النهاردة" },
  ], { subject: "price" });
  assertEquals(kept.length, 2, "a snippet without a figure is not proof the page has none");
  assertEquals(kept[0].row.url, "https://www.youm7.com/story/1");
  assertEquals(kept[1].row.url, "https://www.youm7.com/story/2");
  assertEquals(kept[1].why, "مصري، بس المقتطف مفيهوش رقم بعملة: بيتأخر، ومش بيتشال");
  assertEquals(dropped.length, 0);
});

Deno.test("a number carries its date in the same sentence, and never says only that it is unknown", () => {
  assertEquals(figureDateClause("2026-12-03"), "، بتاريخ 2026-12-03");
  assertEquals(figureDateClause(null), "، بس المصدر مش مكتوب عليه تاريخ");
  assertEquals(figureDateClause("  "), "، بس المصدر مش مكتوب عليه تاريخ");
  for (const clause of [figureDateClause("2026-12-03"), figureDateClause(null)]) {
    assertEquals(/مش عارف|مش أقدر أقولك/.test(clause), false, `the clause refuses instead of answering: ${clause}`);
  }
  assertEquals(/مش عارف|مش أقدر أقولك/.test(SOURCES_WITHOUT_FIGURE_LINE), false, "the no-figure line refuses instead of naming the sources");
});

Deno.test("one classifier decides the subject for both search paths", () => {
  // Measured 21 Dec: the tiers governed the settleSearch path only, and the planner's own search read
  // none of it - so a price question through the planner met no policy at all. Both paths call this.
  assertEquals(subjectOf("الحديد بكام النهاردة؟"), "price");
  assertEquals(subjectOf("سعر الدولار النهاردة"), "price");
  assertEquals(subjectOf("إيه أخبار مصر النهاردة؟"), "news");
  assertEquals(subjectOf("مصاريف تجديد الرخصة في طنطا"), "local");
  assertEquals(subjectOf(""), "local");
});

// The measurement of 21 Dec: ten real price queries, replayed on the same provider, their fifty rows run
// through this function. Fifteen kept, thirty-five dropped, and twenty-four of the drops were
// «نطاق مش مصري» - a third of them Egyptian outlets that are not on the list and do not end in .eg.
Deno.test("an Egyptian outlet without a .eg suffix is a source for an Egyptian price", () => {
  const rows: PolicyRow[] = [
    { url: "https://www.vetogate.com/story/1", title: "سعر الذهب", text: "٣٬٤٥٠ جنيه" },
    { url: "https://www.elwatannews.com/news/2", title: "سعر الفضة", text: "٤٢ جنيه" },
    { url: "https://www.egypttelegraph.com/article/3", title: "بنزين 92", text: "١٥.٢٥ جنيه" },
    { url: "https://www.arabfinance.com/news/4", title: "الأسمنت", text: "٤٬١٠٠ جنيه" },
    { url: "https://www.nilefm.com/story/5", title: "أسعار", text: "١٢ جنيه" },
  ];
  const { kept, dropped } = applySourcePolicy(rows, { subject: "price" });
  assertEquals(dropped.length, 0);
  assertEquals(kept.length, 5);
});

Deno.test("the refusal names another market only when the row carries one", () => {
  const rows: PolicyRow[] = [
    { url: "https://www.alkhaleej.ae/story/1", title: "سعر الذهب في الإمارات", text: "٢٢٠ درهم" },
    { url: "https://www.bbc.com/news/technology-1", title: "Technology prices rise", text: "The price rose" },
    { url: "https://example-news.com/story/3", title: "سعر الحديد", text: "٤٬١٠٠ جنيه" },
  ];
  const { dropped } = applySourcePolicy(rows, { subject: "price" });
  const why = Object.fromEntries(dropped.map((entry) => [entry.row.url, entry.why]));
  assertEquals(why["https://www.alkhaleej.ae/story/1"], "دليل إن الصفحة من سوق تاني: نطاق بلد تانية: .ae");
  assertEquals(why["https://www.bbc.com/news/technology-1"], "دليل إن الصفحة من سوق تاني: النص مش عربي");
  assertEquals(why["https://example-news.com/story/3"], "مش متأكد إنه مصري، ومفيش في المقتطف دليل مصري: بيتشال");
});

Deno.test("a t.co row is a social page, not a foreign domain", () => {
  const { dropped } = applySourcePolicy([{ url: "https://t.co/abc123", title: "سعر الذهب", text: "٣٬٤٥٠ جنيه" }], { subject: "price" });
  assertEquals(dropped[0].why, "صفحة سوشيال: مش مصدر لرقم");
});

Deno.test("a host nobody can place is kept when the row itself shows an Egyptian market", () => {
  // Owner's ruling, 21 Dec, on the measurement: of twelve hosts withheld as "not sure", eleven carried
  // Arabic, an Egyptian pound figure and content that names Egypt, and withholding them emptied
  // thirteen of thirteen replayed price queries.
  const rows: PolicyRow[] = [
    { url: "https://mubasher.info/news/1", title: "حديد", text: "القاهرة - مباشر: أسعار الحديد في الأسواق المصرية 4100 جنيه", published: "2026-12-21" },
    { url: "https://unknown-shop.example/2", title: "offer", text: "65,500 جنيه" },
  ];
  const { kept, dropped } = applySourcePolicy(rows, { subject: "price" });
  const keptUrls = kept.map((entry) => entry.row.url);
  assertEquals(keptUrls.includes("https://mubasher.info/news/1"), true, "an Egyptian market page was withheld for not being on the list");
  assertEquals(dropped.map((entry) => entry.row.url).includes("https://unknown-shop.example/2"), true, "a page with no Egyptian evidence was kept");
});

Deno.test("a kept unplaced row ranks below every confirmed Egyptian row", () => {
  const rows: PolicyRow[] = [
    { url: "https://mubasher.info/news/1", title: "حديد", text: "القاهرة: أسعار الحديد في مصر 4100 جنيه", published: "2026-12-21" },
    { url: "https://www.youm7.com/story/1", title: "حديد", text: "سعر الحديد في مصر 4100 جنيه", published: "2026-12-21" },
  ];
  const { kept } = applySourcePolicy(rows, { subject: "price" });
  assertEquals(kept[0].row.url, "https://www.youm7.com/story/1", "the confirmed Egyptian row does not read first");
});

Deno.test("Egypt in the domain's name is evidence, and it is not a list", () => {
  // Owner's ruling, 21 Dec: aboutmsr.com and tahiamasr.com were withheld because their snippet carried
  // no pound figure, and the snippet is not the page.
  const rows: PolicyRow[] = [
    // A news sentence, not a prices index: a page the classifier reads as an aggregator is refused for
    // that reason before this rule is reached, and that refusal is not what this test is about.
    { url: "https://aboutmsr.com/story/1", title: "حديد عز", text: "حديد عز رفع سعره 4100 جنيه للطن اليوم", published: "2026-12-21" },
    { url: "https://tahiamasr.com/story/2", title: "الحديد", text: "تقرير عن مواد البناء", published: "2026-12-21" },
    { url: "https://gold.ngmisr.com/story/3", title: "الذهب", text: "تقرير", published: "2026-12-21" },
    { url: "https://madar.com/story/4", title: "الحديد", text: "سعر الحديد اليوم في السعودية", published: "2026-12-21" },
    { url: "https://www.bbc.com/news/1", title: "Steel", text: "Steel prices", published: "2026-12-21" },
    { url: "https://www.chotot.com/mua-ban/1", title: "iPhone", text: "65,500 جنيه", published: "2026-12-21" },
    { url: "https://eg.opensooq.com/ar/ads/1", title: "آيفون", text: "2,082,176 جنيه", published: "2026-12-21" },
    { url: "https://www.facebook.com/post/1", title: "سعر", text: "4100 جنيه في مصر", published: "2026-12-21" },
  ];
  const { kept, dropped } = applySourcePolicy(rows, { subject: "price" });
  const keptUrls = kept.map((entry) => entry.row.url);
  const droppedUrls = dropped.map((entry) => entry.row.url);
  // aboutmsr.com is refused as a price aggregator by name in egypt_grounding.ts, which is a different
  // rule and a different judgement; this rule never sees it.
  assertEquals(droppedUrls.includes("https://aboutmsr.com/story/1"), true);
  assertEquals(keptUrls.includes("https://tahiamasr.com/story/2"), true);
  assertEquals(keptUrls.includes("https://gold.ngmisr.com/story/3"), true);
  assertEquals(droppedUrls.includes("https://madar.com/story/4"), true, "a Saudi price page was kept");
  assertEquals(droppedUrls.includes("https://www.bbc.com/news/1"), true);
  assertEquals(droppedUrls.includes("https://www.chotot.com/mua-ban/1"), true, "a Vietnamese page was kept");
  assertEquals(droppedUrls.includes("https://eg.opensooq.com/ar/ads/1"), true, "a classifieds listing was kept");
  assertEquals(droppedUrls.includes("https://www.facebook.com/post/1"), true, "a social page was kept");
});

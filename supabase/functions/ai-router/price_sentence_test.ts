// The price answer is built by code from the row, and an empty price reply fails here.
//
// Measured on the live build, 21 Dec, v667 turn `83155bd9`: a price question came back as «(url)» under a
// sources line - the model wrote the price, three guards edited its sentence, and the body that survived
// said nothing. Owner's ruling the same day: the price path does not pass the freshness gate, and the
// sentence is composed from the kept row - the figure, its unit, the source, the source's date - so the
// model has no say in it. What has no row behind it is not said.
//
// These tests hold the composed sentence, not a call: the last test is the one the owner named, that a
// price turn never serves an empty body while a kept row carries a figure.

import { assertEquals, assertMatch, assertStringIncludes } from "jsr:@std/assert@1";
import { buildPriceSentence, figuresOnTheirPage, PRICE_NO_FIGURE_SENTENCE } from "../_shared/price_sentence.ts";

const ROW = {
  url: "https://www.youm7.com/story/2026/12/20/dollar",
  title: "الدولار يسجل 54.02 جنيه اليوم - اليوم السابع",
  published: "2026-12-20",
};

Deno.test("a kept figure becomes one sentence with the number, the unit, the source and the source's date", () => {
  const sentence = buildPriceSentence({
    figures: [{ value: "54.02", url: ROW.url }],
    rows: [ROW],
  });
  assertEquals(sentence.kind, "figure");
  assertEquals(sentence.figure, "54.02");
  assertEquals(sentence.source, "youm7.com");
  assertEquals(sentence.date, "2026-12-20");
  assertStringIncludes(sentence.text, "54.02 جنيه");
  assertStringIncludes(sentence.text, "youm7.com");
  // The date is the source's, in the Arabic a person reads - not an ISO field inside a sentence.
  assertStringIncludes(sentence.text, "بتاريخ ٢٠ ديسمبر");
  assertStringIncludes(sentence.text, ROW.url);
});

Deno.test("a row that states no date gets no date, and the sentence says so", () => {
  const sentence = buildPriceSentence({
    figures: [{ value: "270", url: "https://example.com/iron" }],
    rows: [{ url: "https://example.com/iron", title: "سعر الحديد", published: "" }],
  });
  assertEquals(sentence.kind, "figure");
  assertEquals(sentence.date, null);
  assertStringIncludes(sentence.text, "270 جنيه");
  assertStringIncludes(sentence.text, "من غير تاريخ ظاهر على الصفحة");
  // No clock is not a source: a sentence with no dated row names no date and no day-word.
  assertEquals(/\d{4}-\d{2}-\d{2}/u.test(sentence.text), false);
  assertEquals(/(?:النهاردة|النهارده|اليوم)/u.test(sentence.text), false);
});

Deno.test("every shape a search writes a date in reaches the sentence as a readable day", () => {
  // Owner's ruling, 21 Dec: no raw timestamp inside an Arabic sentence, and no «بتاريخ غير معروف». The
  // shapes below are the ones the search engine actually writes; the review found the first of them
  // printed as `2026-12-20T10:00:00Z` inside an Arabic sentence. The case lives here, not in memory.
  const shapes = [
    "2026-12-20",
    "2026-12-20T10:00:00Z",
    "2026-12-20T10:00:00+02:00",
    "20 Dec 2026",
    "20/12/2026",
  ];
  for (const published of shapes) {
    const sentence = buildPriceSentence({
      figures: [{ value: "54.02", url: ROW.url }],
      rows: [{ ...ROW, published }],
    });
    assertEquals(sentence.date, "2026-12-20", `the row's date was not read: ${published}`);
    assertStringIncludes(sentence.text, "بتاريخ ٢٠ ديسمبر", `the day was not written for ${published}`);
    assertEquals(/\d{4}-\d{2}-\d{2}/u.test(sentence.text), false, `a raw date reached the sentence: ${published}`);
    assertEquals(/[TZ]\d|\(\+02/.test(sentence.text), false, `a timestamp fragment reached the sentence: ${published}`);
    assertEquals(sentence.text.includes("غير معروف"), false, `an unreadable date was named instead of dropped: ${published}`);
  }
});

Deno.test("a numeric date is stated with its doubt, and the two readings are two different sentences", () => {
  // Owner's ruling, 21 Dec: «١٢/٠٥» read as «١٢ مايو» in full confidence is a wrong number wearing a date,
  // because it may be 5 December. Either the sentence carries the doubt or it takes the no-date branch;
  // what may not happen is the confident reading.
  const first = buildPriceSentence({
    figures: [{ value: "54.02", url: ROW.url }],
    rows: [{ ...ROW, published: "12/05/2026" }],
  });
  const second = buildPriceSentence({
    figures: [{ value: "54.02", url: ROW.url }],
    rows: [{ ...ROW, published: "05/12/2026" }],
  });
  assertEquals(first.text === second.text, false, "two different numeric readings produced one sentence");
  for (const sentence of [first, second]) {
    assertStringIncludes(sentence.text, "تاريخ رقمي قد يكون شهر/يوم");
  }
});

Deno.test("a date the reader cannot read is the no-date branch, never the raw string", () => {
  const sentence = buildPriceSentence({
    figures: [{ value: "270", url: "https://example.com/iron" }],
    rows: [{ url: "https://example.com/iron", title: "سعر الحديد", published: "last week" }],
  });
  assertEquals(sentence.date, null);
  assertStringIncludes(sentence.text, "من غير تاريخ ظاهر على الصفحة");
  assertEquals(sentence.text.includes("last week"), false);
  assertEquals(sentence.text.includes("غير معروف"), false);
});

Deno.test("a figure whose page is not in the kept rows is not said at all", () => {
  const sentence = buildPriceSentence({
    figures: [{ value: "54.02", url: "https://nowhere.example/x" }],
    rows: [ROW],
  });
  assertEquals(sentence.kind, "none");
  assertEquals(sentence.text, PRICE_NO_FIGURE_SENTENCE);
  assertEquals(sentence.figure, null);
});

Deno.test("no figures means the sentence that says there is no figure", () => {
  const sentence = buildPriceSentence({ figures: [], rows: [ROW] });
  assertEquals(sentence.kind, "none");
  assertEquals(sentence.text, PRICE_NO_FIGURE_SENTENCE);
  assertMatch(sentence.text, /مفيش رقم سعر/u);
});

Deno.test("two figures that differ are said as two, each with its own source", () => {
  const sentence = buildPriceSentence({
    figures: [
      { value: "54.02", url: ROW.url },
      { value: "54.16", url: "https://www.almasryalyoum.com/news/details/1" },
    ],
    rows: [
      ROW,
      { url: "https://www.almasryalyoum.com/news/details/1", title: "الدولار اليوم", published: "2026-12-20" },
    ],
  });
  assertEquals(sentence.kind, "range");
  assertStringIncludes(sentence.text, "مختلفين");
  assertStringIncludes(sentence.text, "54.02");
  assertStringIncludes(sentence.text, "54.16");
  assertStringIncludes(sentence.text, "youm7.com");
  assertStringIncludes(sentence.text, "almasryalyoum.com");
  // The row records both numbers, not the first: a row that says one figure over an answer carrying two
  // is the same family as a row that names a cause it did not establish. Owner's ruling, 21 Dec.
  assertEquals(sentence.figures, ["54.02", "54.16"]);
  assertEquals(sentence.sources, ["youm7.com", "almasryalyoum.com"]);
  assertEquals(sentence.dates, ["2026-12-20", "2026-12-20"]);
});

Deno.test("the same figure on two pages is one sentence, not a range against itself", () => {
  const second = { url: "https://www.almasryalyoum.com/news/details/1", title: "الدولار", published: "2026-12-20" };
  const sentence = buildPriceSentence({
    figures: [{ value: "54.02", url: ROW.url }, { value: "54.02", url: second.url }],
    rows: [ROW, second],
  });
  assertEquals(sentence.kind, "figure");
  assertEquals(sentence.text.split("54.02").length - 1, 1);
});

Deno.test("a price turn never serves an empty body: the sentence is there with a row, and the honest one without", () => {
  // The owner's test, 21 Dec: «لفة سعر ترجع رقم وتاريخ ومصدر، أو جملة صريحة إنه مفيش رقم. الرد الفاضي
  // يسقط التست.» The composed text is what is served on this path, so the assertion is on it: no branch
  // returns an empty or whitespace-only body.
  const withFigure = buildPriceSentence({ figures: [{ value: "50.85", url: ROW.url }], rows: [ROW] });
  const withoutFigure = buildPriceSentence({ figures: [], rows: [ROW] });
  for (const sentence of [withFigure, withoutFigure]) {
    assertEquals(sentence.text.trim().length > 0, true, "a price turn served an empty body");
  }
  assertStringIncludes(withFigure.text, "50.85");
  assertStringIncludes(withFigure.text, "youm7.com");
  assertStringIncludes(withFigure.text, "٢٠ ديسمبر");
  assertEquals(withoutFigure.text, PRICE_NO_FIGURE_SENTENCE);
});

Deno.test("a page that opens without the figure gives no number, not a number from its snippet", async () => {
  // Owner's ruling, 21 Dec, after the harness gate served «20 جنيه من cbe.org.eg» for the dollar:
  // cbe.org.eg returns 200 with 269 bytes of a JS shell and states no figure at all, and the 20 came from
  // the snippet. The snippet is not a source; the page is.
  const shell = "<html><head><script>var a=1;</script></head><body></body></html>";
  const kept = (await figuresOnTheirPage({
    figures: [{ value: "20", url: "https://www.cbe.org.eg/en/exchange-rates" }],
    rows: [{ url: "https://www.cbe.org.eg/en/exchange-rates", title: "Exchange Rates", published: "2026-12-21" }],
    readPage: async () => ({ text: shell, status: 200 }),
  })).kept;
  assertEquals(kept.length, 0);
  const sentence = buildPriceSentence({ figures: kept, rows: [] });
  assertEquals(sentence.text, PRICE_NO_FIGURE_SENTENCE);
  assertEquals(sentence.text.includes("20 جنيه"), false);
});

Deno.test("a page that states the figure keeps it, with its date", async () => {
  const kept = (await figuresOnTheirPage({
    figures: [{ value: "54.02", url: ROW.url }],
    rows: [ROW],
    readPage: async () => ({ text: "<p>سعر الدولار 54.02 جنيه للبيع اليوم</p>", status: 200 }),
  })).kept;
  assertEquals(kept.length, 1);
  const sentence = buildPriceSentence({ figures: kept, rows: [ROW] });
  assertStringIncludes(sentence.text, "54.02 جنيه");
});

Deno.test("a page that does not open gives no number", async () => {
  const kept = (await figuresOnTheirPage({
    figures: [{ value: "54.02", url: ROW.url }],
    rows: [ROW],
    readPage: async () => ({ text: null, status: 403 }),
  })).kept;
  assertEquals(kept.length, 0);
});

Deno.test("a figure whose page is not in the rows is never fetched", async () => {
  let asked = 0;
  const kept = (await figuresOnTheirPage({
    figures: [{ value: "54.02", url: "https://nowhere.example/x" }],
    rows: [ROW],
    readPage: async () => { asked += 1; return { text: "54.02", status: 200 }; },
  })).kept;
  assertEquals(kept.length, 0);
  assertEquals(asked, 0);
});

Deno.test("an Arabic figure on an Arabic page matches: the live shape, not a Latin example", async () => {
  // The owner's measurement, 21 Dec: every live reply is written in Arabic digits («٥٠٫٨٥», «٤١٠٠»,
  // «٥٧٩٠»), so a suite that only tests Latin numbers is green about a comparison that never runs.
  const kept = (await figuresOnTheirPage({
    figures: [{ value: "٥٠٫٨٥", url: ROW.url }],
    rows: [ROW],
    readPage: async () => ({ text: "<p>سعر الدولار ٥٠٫٨٥ جنيه للبيع</p>", status: 200 }),
  })).kept;
  assertEquals(kept.length, 1);
  // And the two shapes cross: an Arabic figure on a page written in Latin digits is the same number.
  const crossed = (await figuresOnTheirPage({
    figures: [{ value: "٥٤٫٠٢", url: ROW.url }],
    rows: [ROW],
    readPage: async () => ({ text: "<p>سعر الدولار 54.02 جنيه</p>", status: 200 }),
  })).kept;
  assertEquals(crossed.length, 1);
});

Deno.test("a figure is a number of its own: «٢٠» is not inside «2026-12-21»", async () => {
  // This is the defect the owner named: «٢٠» matched inside the date and the dollar answer served «20 جنيه».
  const kept = (await figuresOnTheirPage({
    figures: [{ value: "٢٠", url: ROW.url }],
    rows: [ROW],
    readPage: async () => ({ text: "<p>آخر تحديث 2026-12-21 — سعر الدولار غير معلن</p>", status: 200 }),
  })).kept;
  assertEquals(kept.length, 0);
  // A page that does state 20 on its own keeps it.
  const stated = (await figuresOnTheirPage({
    figures: [{ value: "20", url: ROW.url }],
    rows: [ROW],
    readPage: async () => ({ text: "<p>الحد الأدنى 20 جنيه</p>", status: 200 }),
  })).kept;
  assertEquals(stated.length, 1);
});

Deno.test("one budget for all the pages: a page that never opens gives no figure and does not hold the turn", async () => {
  const kept = (await figuresOnTheirPage({
    figures: [{ value: "54.02", url: ROW.url }],
    rows: [ROW],
    readPage: () => new Promise(() => {}),
    budgetMs: 120,
  })).kept;
  assertEquals(kept.length, 0);
});

Deno.test("the pages are fetched together, not one after another", async () => {
  const urls = ["https://a.example/1", "https://b.example/2", "https://c.example/3"];
  let inFlight = 0;
  let peak = 0;
  const kept = (await figuresOnTheirPage({
    figures: urls.map((url, index) => ({ value: String(50 + index), url })),
    rows: urls.map((url) => ({ url, title: "t", published: "2026-12-20" })),
    readPage: async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 40));
      inFlight -= 1;
      return { text: "السعر 50 و51 و52 جنيه", status: 200 };
    },
    budgetMs: 1000,
  })).kept;
  assertEquals(peak, 3);
  assertEquals(kept.length, 3);
});

Deno.test("the reader writes a row for every page it opened, and the gate reads it", async () => {
  // Owner's ruling, 21 Dec: the reader writes `opened`, `numberFound`, `status` and the host, the sentence
  // is built from it, and the gate reads the same row instead of fetching again - because most news sites
  // answer 403 to a second fetch, and a gate that re-reads refuses every real source.
  const { kept, checks } = await figuresOnTheirPage({
    figures: [
      { value: "54.16", url: "https://www.almasryalyoum.com/news/details/1" },
      { value: "53.90", url: "https://www.youm7.com/story/1" },
    ],
    rows: [
      { url: "https://www.almasryalyoum.com/news/details/1", title: "الدولار", published: "2026-12-20" },
      { url: "https://www.youm7.com/story/1", title: "الدولار", published: "2026-12-20" },
    ],
    readPage: async (url) => url.includes("almasryalyoum")
      ? { text: "<p>سعر الدولار 54.16 جنيه</p>", status: 200 }
      : { text: null, status: 403 },
  });
  assertEquals(kept.length, 1);
  assertEquals(checks.length, 2);
  const opened = checks.find((check) => check.host === "almasryalyoum.com");
  const refused = checks.find((check) => check.host === "youm7.com");
  assertEquals(opened?.opened, true);
  assertEquals(opened?.numberFound, true);
  assertEquals(opened?.status, 200);
  assertEquals(refused?.opened, false);
  assertEquals(refused?.numberFound, false);
  assertEquals(refused?.status, 403);
  assertEquals(typeof opened?.at, "string");
});

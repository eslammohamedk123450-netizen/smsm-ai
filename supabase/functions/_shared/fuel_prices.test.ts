// The fuel block: a price with its decision date, or no price at all.
import { assert, assertEquals } from "jsr:@std/assert";
import {
  FUEL_HOTLINES,
  FUEL_PAGE_URL,
  fuelFactsBlock,
  isAllowedByRobots,
  parseFuelPage,
  readFuelPrices,
  type FuelCacheStore,
  type FuelFetchLike,
  type FuelReading,
} from "./fuel_prices.ts";

// The page as it was served on 15 Dec 2026, cut down to the parts that carry the facts: the decision
// line, the hold-until line, and one row per product with the previous price after it.
const PAGE = `<html><body>
<div>آخر تحديث للأسعار: منذ 5 أيام · الخميس 10 ديسمبر 2026</div>
<div>آخر قرار رسمي الخميس 10 ديسمبر 2026 لجنة التسعير التلقائي تحرك أسعار البنزين والسولار وغاز السيارات والبوتاجاز</div>
<div>الأسعار ثابتة حتى 31 مارس 2027</div>
<ul>
<li><span>بنزين 95</span><b>26.50</b>جنيه/لتر<span>+2.50</span><span>كان 24</span></li>
<li><span>بنزين 92</span><b>24.50</b>جنيه/لتر<span>+2.25</span><span>كان 22.25</span></li>
<li><span>بنزين 80</span><b>22.75</b>جنيه/لتر<span>+2</span><span>كان 20.75</span></li>
<li><span>السولار</span><b>22.50</b>جنيه/لتر<span>+2</span><span>كان 20.50</span></li>
<li><span>غاز تموين السيارات</span><b>15.50</b>جنيه/م³<span>كان 13</span></li>
<li><span>أسطوانة البوتاجاز المنزلي 12.5 كجم</span><b>300</b>جنيه<span>كان 275</span></li>
<li><span>أسطوانة البوتاجاز التجاري 25 كجم</span><b>600</b>جنيه<span>كان 550</span></li>
</ul>
</body></html>`;

// The same page without the decision line: prices but nothing that dates them.
const UNDATED_PAGE = PAGE.replace(/<div>آخر قرار رسمي[^<]*<\/div>/, "");

// masrawy's robots.txt as it was served on 15 Dec 2026, the `User-agent: *` group, verbatim. The rule
// that matters is the last one: `Disallow: *.aspx*`.
const ROBOTS = `User-agent: *
Disallow: */bin
Disallow: */ctrl
Disallow: */ctrlt
Disallow: */Masrawy_Lite
Disallow: */masrawy_lite
Disallow: */xml
Disallow: */lib/
Disallow: */swf/
Disallow: */*.axd
Disallow: */news/2006/
Disallow: */news/2007/
Disallow: */news/2008/
Disallow: */news/2009/
Disallow: */news/2010/
Disallow: */new/
Disallow: */2006/
Disallow: */2007/
Disallow: */2008/
Disallow: */2009/
Disallow: */2010/
Disallow: */sports/media/images/
Disallow: */sports/media/videos/
Disallow: */nateega/2008/
Disallow: */nateega/2010/
Disallow: */nateega/2011/
Disallow: */news/dynamicservices
Disallow: */chat2007/
Disallow: */news/world/reuters/
Disallow: */women/
Disallow: */Classfied/
Disallow: */sms/freesms/
Disallow: */freenet/
Disallow: */petition/
Disallow: */games/
Disallow: */Albums/
Disallow: */albums/
Disallow: */samiyusuf
Disallow: */controls
Disallow: */files/post
Disallow: */files/category
Disallow: */files/area
Disallow: */files/slider
Disallow: */files/general
Disallow: */files/pageslide
Disallow: */vas
Disallow: */widget
Disallow: */49151695/
Disallow: */WebForms/Comment.aspx
Disallow: */webforms/comment.aspx
Disallow: */ar/ContactUs?returnURL=
Disallow: */ar/contactus?returnurl=
Disallow: */mail
Disallow: *beta
Disallow: *beta*
Disallow: *aflam
Disallow: */ar/register
Disallow: *mtest.masrawy.com
Disallow: */ctrl/
Disallow: */ctrlt/
Disallow: */news/dynamicservices/
Disallow: */chat2007/
Disallow: */nateega/2008/
Disallow: */nateega/2010/
Disallow: */nateega/2011/
Disallow: */News/World/Reuters/
Disallow: */Classfied/
Disallow: *mtest.masrawy.com/*
Disallow: */polldetail.aspx
Disallow: */polldetail.aspx
Disallow: */moraselon
Disallow: */ketabat
Disallow: */coupons
Disallow: */Account/ExternalLogin*
Disallow: */cdn-cgi/challenge-platform*
Disallow: */article/addpostview*
Disallow: */article/addpostview
Disallow: */Article/AddPostView*
Disallow: */Article/AddPostView
Disallow: */General/InterestingArticles*
Disallow: */General/InterestingArticles
Disallow: */General/WayaContent*
Disallow: */General/WayaContent
Disallow: */General/GetLocation
Disallow: */General/GetLocation*
Disallow: */NewsPointer
Disallow: */~/*
Disallow: *.aspx*
Disallow: /search
Allow: /`;

const USER_AGENT = "suly-egypt-grounding/1.0 (+https://suly.cloud)";

function pageFetch(html: string, calls?: { count: number }): FuelFetchLike {
  return async (input: string) => {
    if (String(input).includes("robots.txt")) return new Response(ROBOTS, { status: 200 });
    if (calls) calls.count += 1;
    return new Response(html, { status: 200 });
  };
}

function storeWith(value: string | null): { store: FuelCacheStore; writes: string[] } {
  const writes: string[] = [];
  const store: FuelCacheStore = {
    from() {
      return {
        select() {
          return {
            eq() {
              return { maybeSingle: async () => ({ data: value === null ? null : { setting_value: value }, error: null }) };
            },
          };
        },
        upsert: async (row: Record<string, unknown>) => {
          writes.push(String(row.setting_value));
          return { error: null };
        },
      };
    },
  };
  return { store, writes };
}

Deno.test("the page gives the seven products the committee priced, with their units", () => {
  const parsed = parseFuelPage(PAGE);
  const byName = Object.fromEntries(parsed.items.map((item) => [item.product, `${item.price} ${item.unit}`]));
  assertEquals(byName["بنزين 95"], "26.5 جنيه/لتر");
  assertEquals(byName["بنزين 92"], "24.5 جنيه/لتر");
  assertEquals(byName["بنزين 80"], "22.75 جنيه/لتر");
  assertEquals(byName["السولار"], "22.5 جنيه/لتر");
  assertEquals(byName["غاز تموين السيارات"], "15.5 جنيه/م³");
  assertEquals(byName["أسطوانة البوتاجاز المنزلي 12.5 كجم"], "300 جنيه");
  assertEquals(byName["أسطوانة البوتاجاز التجاري 25 كجم"], "600 جنيه");
});

Deno.test("the current price wins over the previous one printed after it", () => {
  // Every row carries «كان 24» and friends. Reading the second number would answer with last month's
  // price, which is the exact failure the ministry page produced.
  const parsed = parseFuelPage(PAGE);
  const ninetyTwo = parsed.items.find((item) => item.product === "بنزين 92");
  assertEquals(ninetyTwo?.price, 24.5);
});

Deno.test("a headline that mentions two products does not lend one its neighbour's price", () => {
  // «البنزين والسولار» appears above the table. The word-initial «والسولار» must not match as a row.
  const parsed = parseFuelPage(PAGE);
  const diesel = parsed.items.filter((item) => item.product === "السولار");
  assertEquals(diesel.length, 1);
  assertEquals(diesel[0].price, 22.5);
});

Deno.test("the decision date comes from the decision line, not from the update timestamp", () => {
  const parsed = parseFuelPage(PAGE);
  assertEquals(parsed.decisionDate, "10 ديسمبر 2026");
  assertEquals(parsed.holdsUntil, "31 مارس 2027");
});

Deno.test("a page with prices and no decision date yields no price at all", async () => {
  const reading = await readFuelPrices({ fetchImpl: pageFetch(UNDATED_PAGE), now: new Date("2026-12-15T00:00:00Z") });
  assertEquals(reading.ok, false);
  assertEquals(reading.reason, "no_date");
  const block = fuelFactsBlock(reading);
  assert(!/جنيه\//.test(block), "an undated price must never reach the block");
  assert(block.includes("مفيش سعر متاح"), "the block says there is no price");
});

Deno.test("a good read speaks the decision date and never the moment of asking", async () => {
  const reading = await readFuelPrices({ fetchImpl: pageFetch(PAGE), now: new Date("2026-12-15T00:00:00Z") });
  assertEquals(reading.ok, true);
  const block = fuelFactsBlock(reading);
  assert(block.includes("10 ديسمبر 2026"), "the decision date is in the block");
  assert(!block.includes("15 ديسمبر"), "the fetch day is not in the block");
  assert(!block.includes("النهارده"), "the block never says today");
  assert(block.includes("24.5 جنيه/لتر"), "the price is in the block");
  assert(block.includes("31 مارس 2027"), "the hold-until date is in the block");
});

Deno.test("one product can be asked for alone, and an unknown one falls back to the whole list", () => {
  const parsed = parseFuelPage(PAGE);
  const reading: FuelReading = {
    ok: true,
    items: parsed.items,
    decisionDate: parsed.decisionDate,
    holdsUntil: parsed.holdsUntil,
    source: FUEL_PAGE_URL,
    readAt: "2026-12-15T00:00:00Z",
  };
  const one = fuelFactsBlock(reading, "بنزين 92");
  assert(one.includes("بنزين 92") && !one.includes("بنزين 95"), "only the asked product");
  const unknown = fuelFactsBlock(reading, "حاجة مش موجودة");
  assert(unknown.includes("بنزين 95"), "an unknown product answers with the list rather than nothing");
});

Deno.test("the page is read once a week, not once a turn", async () => {
  const first = await readFuelPrices({ fetchImpl: pageFetch(PAGE), now: new Date("2026-12-15T00:00:00Z"), store: storeWith(null).store });
  const { store, writes } = storeWith(JSON.stringify({ savedAt: first.readAt, reading: first }));
  const calls = { count: 0 };
  const second = await readFuelPrices({ fetchImpl: pageFetch(PAGE, calls), now: new Date("2026-12-18T00:00:00Z"), store });
  assertEquals(calls.count, 0, "a three-day-old reading is used without a fetch");
  assertEquals(second.fromCache, true);
  assertEquals(second.decisionDate, "10 ديسمبر 2026");
  assertEquals(writes.length, 0, "a cache hit writes nothing");
});

Deno.test("after seven days the page is read again", async () => {
  const first = await readFuelPrices({ fetchImpl: pageFetch(PAGE), now: new Date("2026-12-15T00:00:00Z"), store: storeWith(null).store });
  const { store } = storeWith(JSON.stringify({ savedAt: first.readAt, reading: first }));
  const calls = { count: 0 };
  await readFuelPrices({ fetchImpl: pageFetch(PAGE, calls), now: new Date("2026-12-23T00:00:00Z"), store });
  assertEquals(calls.count, 1, "an eight-day-old reading is refetched");
});

Deno.test("a refused fetch falls back to the dated reading already stored, and says how old it is", async () => {
  const first = await readFuelPrices({ fetchImpl: pageFetch(PAGE), now: new Date("2026-12-15T00:00:00Z"), store: storeWith(null).store });
  const { store } = storeWith(JSON.stringify({ savedAt: first.readAt, reading: first }));
  const refused: FuelFetchLike = async (input: string) => {
    if (String(input).includes("robots.txt")) return new Response(ROBOTS, { status: 200 });
    return new Response("forbidden", { status: 403 });
  };
  const reading = await readFuelPrices({ fetchImpl: refused, now: new Date("2026-12-30T00:00:00Z"), store });
  assertEquals(reading.ok, true);
  assertEquals(reading.fromCache, true);
  assertEquals(reading.cacheAgeDays, 15);
  assert(fuelFactsBlock(reading).includes("10 ديسمبر 2026"), "the stored decision date is still spoken");
});

Deno.test("a refused fetch with nothing stored is an honest no-price, not a guess", async () => {
  const refused: FuelFetchLike = async (input: string) => {
    if (String(input).includes("robots.txt")) return new Response(ROBOTS, { status: 200 });
    return new Response("forbidden", { status: 403 });
  };
  const reading = await readFuelPrices({ fetchImpl: refused, now: new Date("2026-12-15T00:00:00Z"), store: storeWith(null).store });
  assertEquals(reading.ok, false);
  assertEquals(reading.reason, "unreadable");
  assertEquals(reading.items.length, 0);
});

Deno.test("the hotlines are the only hardcoded numbers, and they carry their source", () => {
  assertEquals(FUEL_HOTLINES.length, 2);
  for (const line of FUEL_HOTLINES) {
    assert(/^[0-9]+$/.test(line.number), `${line.number} is digits`);
    assertEquals(line.source, "petrogas.com.eg");
  }
  const reading: FuelReading = {
    ok: true,
    items: [{ product: "أسطوانة البوتاجاز المنزلي 12.5 كجم", price: 300, unit: "جنيه" }],
    decisionDate: "10 ديسمبر 2026",
    holdsUntil: null,
    source: FUEL_PAGE_URL,
    readAt: "2026-12-15T00:00:00Z",
  };
  const block = fuelFactsBlock(reading);
  assert(block.includes("19096"), "the butane hotline is in a butane answer");
  assert(block.includes("01558946822"), "the emergency room number is in a butane answer");
});

Deno.test("a petrol answer does not carry the cylinder hotlines", () => {
  const reading: FuelReading = {
    ok: true,
    items: [{ product: "بنزين 92", price: 24.5, unit: "جنيه/لتر" }],
    decisionDate: "10 ديسمبر 2026",
    holdsUntil: null,
    source: FUEL_PAGE_URL,
    readAt: "2026-12-15T00:00:00Z",
  };
  const block = fuelFactsBlock(reading, "بنزين 92");
  assert(!block.includes("19096"), "no cylinder hotline in a petrol answer");
});

Deno.test("robots: /fuel-prices is allowed and its .aspx variant is not", () => {
  // `Disallow: *.aspx*` is a pattern, not a host-wide block: it matches any path containing .aspx. The
  // page we read has no .aspx in it, and the day that changes the tool stops reading instead of pricing.
  assertEquals(isAllowedByRobots(ROBOTS, "https://www.masrawy.com/fuel-prices", USER_AGENT), true);
  assertEquals(isAllowedByRobots(ROBOTS, "https://www.masrawy.com/fuel-prices.aspx", USER_AGENT), false);
  assertEquals(isAllowedByRobots(ROBOTS, "https://www.masrawy.com/news/2026/12/10/x.aspx", USER_AGENT), false);
  assertEquals(isAllowedByRobots(ROBOTS, "https://www.masrawy.com/news/news_egypt/details/1", USER_AGENT), true);
});

Deno.test("robots: a group that names our user agent wins over the star group", () => {
  const text = [
    "User-agent: *",
    "Disallow: /",
    "",
    "User-agent: suly-egypt-grounding",
    "Disallow: /fuel-prices",
  ].join("\n");
  assertEquals(isAllowedByRobots(text, "https://www.masrawy.com/fuel-prices", USER_AGENT), false);
  assertEquals(isAllowedByRobots(text, "https://www.masrawy.com/other", USER_AGENT), true);
});

Deno.test("robots: the longer pattern wins, and a tie goes to Allow", () => {
  const text = ["User-agent: *", "Disallow: /news", "Allow: /news/prices"].join("\n");
  assertEquals(isAllowedByRobots(text, "https://www.masrawy.com/news/prices", USER_AGENT), true);
  assertEquals(isAllowedByRobots(text, "https://www.masrawy.com/news/other", USER_AGENT), false);
});

Deno.test("a robots file we cannot read means no price, not a price", async () => {
  const fetchImpl: FuelFetchLike = async (input: string) => {
    if (String(input).includes("robots.txt")) return new Response("nope", { status: 500 });
    return new Response(PAGE, { status: 200 });
  };
  const reading = await readFuelPrices({ fetchImpl, now: new Date("2026-12-15T00:00:00Z") });
  assertEquals(reading.ok, false);
  assertEquals(reading.reason, "not_permitted");
});

Deno.test("a page that redirects into a disallowed path is refused", async () => {
  const fetchImpl: FuelFetchLike = async (input: string) => {
    if (String(input).includes("robots.txt")) return new Response(ROBOTS, { status: 200 });
    const response = new Response(PAGE, { status: 200 });
    Object.defineProperty(response, "url", { value: "https://www.masrawy.com/fuel-prices.aspx" });
    return response;
  };
  const reading = await readFuelPrices({ fetchImpl, now: new Date("2026-12-15T00:00:00Z") });
  assertEquals(reading.ok, false);
  assertEquals(reading.reason, "not_permitted");
});

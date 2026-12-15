import { assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  CBE_MARKET_URL,
  CBE_OFFICIAL_URL,
  CBE_ROBOTS_URL,
  currencyCodeFor,
  currencyFacts,
  currencyFactsBlock,
  parseCbePage,
  readCurrencyRates,
  type CurrencyDeps,
  type CurrencyReading,
} from "./currency_rates.ts";

/**
 * The rate's contract, one test per rule.
 *
 * The two page fixtures are the real pages as extracted on 15 Dec 2026, cut to the rows that matter,
 * so a change in how CBE prints a table fails here before a number is spoken.
 */

const OFFICIAL_PAGE = `CBE Exchange Rates

# CBE Exchange Rates

 Last Updated: 14 Dec 2026

CBE Official Exchange rates and prices are expressed in pounds. Rates for Date: 14/12/2026

| Currency | Buy | Sell |
| --- | --- | --- |
| US Dollar | 54.2634 | 54.4034 |
| Euro | 58.3549 | 58.5163 |
| Pound Sterling | 69.8479 | 70.0444 |
| Saudi Riyal | 14.4525 | 14.4906 |
| UAE Dirham | 14.7740 | 14.8125 |
| Kuwaiti Dinar | 175.1563 | 175.6649 |
| Chinese Yuan | 8.1076 | 8.1290 |

This page was last updated 14 Dec 2026`;

const MARKET_PAGE = `Exchange Rates

# Exchange Rates

 Last Updated: 14 Dec 2026

Average Market Rate in EGP 14 Dec 2026

| Currency | Buy | Sell |
| --- | --- | --- |
| US Dollar | 54.2711 | 54.3711 |
| Euro | 58.3469 | 58.6882 |

This page was last updated 14 Dec 2026`;

/** The served robots file: everything allowed except the CMS path. */
const ROBOTS = `User-agent: *
Disallow: /sitecore`;

const at = (iso: string) => new Date(`${iso}T09:00:00Z`);

function deps(pages: Record<string, string | null>, options: { store?: unknown; now?: string; robots?: string | null } = {}) {
  const asked: string[] = [];
  const value: CurrencyDeps = {
    extract: (url) => {
      asked.push(url);
      if (url === CBE_ROBOTS_URL) return Promise.resolve(options.robots === undefined ? ROBOTS : options.robots);
      return Promise.resolve(pages[url] ?? null);
    },
    store: (options.store ?? null) as CurrencyDeps["store"],
    now: at(options.now ?? "2026-12-15"),
  };
  return { deps: value, asked };
}

/** Deps with no extract key at all: the search index is the only reader. */
function searchOnly(pages: Record<string, string | null>, options: { now?: string } = {}) {
  const asked: string[] = [];
  const value: CurrencyDeps = {
    search: ({ url }) => {
      asked.push(url);
      return Promise.resolve(pages[url] ?? null);
    },
    store: null,
    now: at(options.now ?? "2026-12-15"),
  };
  return { deps: value, asked };
}

/** A settings table that keeps one row per key, which is all the cache uses. */
function fakeStore(rows: Record<string, string> = {}) {
  const saved: Record<string, string> = { ...rows };
  return {
    saved,
    from() {
      let key = "";
      const builder = {
        select() { return builder; },
        eq(_column: string, value: string) { key = value; return builder; },
        maybeSingle: () => Promise.resolve({ data: saved[key] ? { setting_value: saved[key] } : null }),
        upsert: (row: Record<string, unknown>) => {
          saved[String(row.setting_key)] = String(row.setting_value);
          return Promise.resolve({ error: null });
        },
      };
      return builder;
    },
  };
}

Deno.test("currency_rates: the official page gives the rate with the date the page prints", async () => {
  const { deps: value } = deps({ [CBE_OFFICIAL_URL]: OFFICIAL_PAGE });
  const reading = await readCurrencyRates("USD", value);
  assertEquals(reading.ok, true);
  assertEquals(reading.basis, "official");
  assertEquals(reading.quote?.buy, 54.2634);
  assertEquals(reading.quote?.sell, 54.4034);
  assertEquals(reading.rateDate, "2026-12-14");
  assertEquals(reading.source, CBE_OFFICIAL_URL);
});

Deno.test("currency_rates: the page's date is not today, so today is not claimed", async () => {
  const { deps: value } = deps({ [CBE_OFFICIAL_URL]: OFFICIAL_PAGE });
  const reading = await readCurrencyRates("USD", value);
  assertEquals(reading.isToday, false);
});

Deno.test("currency_rates: a page dated today says today", async () => {
  const { deps: value } = deps({ [CBE_OFFICIAL_URL]: OFFICIAL_PAGE }, { now: "2026-12-14" });
  const reading = await readCurrencyRates("USD", value);
  assertEquals(reading.isToday, true);
});

Deno.test("currency_rates: numbers with no rate date produce no rate at all", async () => {
  const undated = OFFICIAL_PAGE.replace("Rates for Date: 14/12/2026", "");
  const parsed = parseCbePage(undated, "official");
  assertEquals(parsed.rateDate, null);
  const { deps: value } = deps({ [CBE_OFFICIAL_URL]: undated });
  const reading = await readCurrencyRates("USD", value);
  assertEquals(reading.ok, false);
  assertEquals(reading.quote, null);
  assertEquals(reading.reason, "no_date");
});

Deno.test("currency_rates: the page's own update stamp is never read as the rate date", async () => {
  // "Last Updated: 14 Dec 2026" stays on the page; the rate label is what dates the number.
  const parsed = parseCbePage(OFFICIAL_PAGE.replace("Rates for Date: 14/12/2026", ""), "official");
  assertEquals(parsed.rateDate, null);
});

Deno.test("currency_rates: a dated page without this currency is no_rate, not a neighbour's price", async () => {
  const { deps: value } = deps({ [CBE_OFFICIAL_URL]: OFFICIAL_PAGE });
  const reading = await readCurrencyRates("KWD", value);
  assertEquals(reading.ok, true);
  assertEquals(reading.quote?.buy, 175.1563);
  const missing = OFFICIAL_PAGE.replace(/\| Kuwaiti Dinar \| 175\.1563 \| 175\.6649 \|/, "");
  const second = await readCurrencyRates("KWD", deps({ [CBE_OFFICIAL_URL]: missing }).deps);
  assertEquals(second.ok, false);
  assertEquals(second.reason, "no_rate");
});

Deno.test("currency_rates: the market average is used only when the official page cannot be read, and is labelled", async () => {
  const { deps: value } = deps({ [CBE_OFFICIAL_URL]: null, [CBE_MARKET_URL]: MARKET_PAGE });
  const reading = await readCurrencyRates("USD", value);
  assertEquals(reading.ok, true);
  assertEquals(reading.basis, "market");
  assertEquals(reading.quote?.buy, 54.2711);
  assertStringIncludes(currencyFactsBlock(reading), "متوسط سوق");
  assertStringIncludes(currencyFactsBlock(reading), "مش السعر الرسمي");
});

Deno.test("currency_rates: nothing readable and nothing stored is an honest no-rate", async () => {
  const { deps: value } = deps({ [CBE_OFFICIAL_URL]: null, [CBE_MARKET_URL]: null });
  const reading = await readCurrencyRates("USD", value);
  assertEquals(reading.ok, false);
  assertEquals(reading.reason, "unreadable");
  assertStringIncludes(currencyFactsBlock(reading), "مفيش رقم متاح");
});

Deno.test("currency_rates: a refused robots file is a refusal, and the page is never fetched", async () => {
  const { deps: value, asked } = deps({ [CBE_OFFICIAL_URL]: OFFICIAL_PAGE }, { robots: null });
  const reading = await readCurrencyRates("USD", value);
  assertEquals(reading.ok, false);
  assertEquals(reading.reason, "not_permitted");
  assertEquals(asked, [CBE_ROBOTS_URL]);
});

Deno.test("currency_rates: a robots file that disallows our path is honoured", async () => {
  const { deps: value } = deps({ [CBE_OFFICIAL_URL]: OFFICIAL_PAGE }, { robots: "User-agent: *\nDisallow: /en/" });
  const reading = await readCurrencyRates("USD", value);
  assertEquals(reading.ok, false);
  assertEquals(reading.reason, "not_permitted");
});

Deno.test("currency_rates: a stored dated reading answers when a fresh read fails, and says how old it is", async () => {
  const store = fakeStore({
    currency_rates_cache: JSON.stringify({
      savedAt: "2026-12-10T09:00:00.000Z",
      reading: {
        ok: true,
        basis: "official",
        reader: "extract",
        quote: { code: "USD", name: "الدولار الأمريكي", buy: 54.1, sell: 54.3 },
        rateDate: "2026-12-10",
        rateDateText: "Rates for Date: 10/12/2026",
        isToday: false,
        source: CBE_OFFICIAL_URL,
        readAt: "2026-12-10T09:00:00.000Z",
      } satisfies CurrencyReading,
    }),
  });
  const { deps: value } = deps({ [CBE_OFFICIAL_URL]: null, [CBE_MARKET_URL]: null }, { store });
  const reading = await readCurrencyRates("USD", value);
  assertEquals(reading.ok, true);
  assertEquals(reading.fromCache, true);
  assertEquals(reading.cacheAgeDays, 5);
  assertStringIncludes(currencyFactsBlock(reading), "محفوظة من 5 يوم");
});

Deno.test("currency_rates: a fresh stored reading is answered without reading the page at all", async () => {
  const store = fakeStore();
  const first = deps({ [CBE_OFFICIAL_URL]: OFFICIAL_PAGE }, { store });
  await readCurrencyRates("USD", first.deps);
  assertEquals(Object.keys(store.saved).sort(), ["currency_rates_cache", "currency_robots_cache"]);
  const second = deps({ [CBE_OFFICIAL_URL]: null }, { store });
  const reading = await readCurrencyRates("USD", second.deps);
  assertEquals(reading.ok, true);
  assertEquals(reading.fromCache, true);
  assertEquals(second.asked, []);
});

Deno.test("currency_rates: Arabic-Indic digits and the Arabic decimal separator parse to the same number", async () => {
  const arabic = OFFICIAL_PAGE.replace("| US Dollar | 54.2634 | 54.4034 |", "| US Dollar | ٥٤٫٢٦٣٤ | ٥٤٫٤٠٣٤ |");
  const parsed = parseCbePage(arabic, "official");
  const quote = parsed.quotes.find((row) => row.code === "USD");
  assertEquals(quote?.buy, 54.2634);
  assertEquals(quote?.sell, 54.4034);
});

Deno.test("currency_rates: two sides an order of magnitude apart are a parse failure, not a rate", async () => {
  // A row read across a lost separator looks like this: 54 and 2634. It is dropped, not spoken.
  const broken = OFFICIAL_PAGE.replace("| US Dollar | 54.2634 | 54.4034 |", "| US Dollar | 54 | 2634 |");
  const parsed = parseCbePage(broken, "official");
  assertEquals(parsed.quotes.find((row) => row.code === "USD"), undefined);
});

Deno.test("currency_rates: the currency the model named is the currency answered", async () => {
  assertEquals(currencyCodeFor("دولار"), "USD");
  assertEquals(currencyCodeFor("USD"), "USD");
  assertEquals(currencyCodeFor(""), "USD");
  assertEquals(currencyCodeFor(undefined), "USD");
  assertEquals(currencyCodeFor("يورو"), "EUR");
  assertEquals(currencyCodeFor("euro"), "EUR");
  assertEquals(currencyCodeFor("استرليني"), "GBP");
  assertEquals(currencyCodeFor("ريال سعودي"), "SAR");
  const { deps: value } = deps({ [CBE_OFFICIAL_URL]: OFFICIAL_PAGE });
  const reading = await readCurrencyRates(currencyCodeFor("يورو"), value);
  assertEquals(reading.quote?.buy, 58.3549);
  assertStringIncludes(currencyFactsBlock(reading, "EUR"), "اليورو");
});

Deno.test("currency_rates: the block carries both sides of the quote and the page's date", async () => {
  const { deps: value } = deps({ [CBE_OFFICIAL_URL]: OFFICIAL_PAGE });
  const block = currencyFactsBlock(await readCurrencyRates("USD", value));
  assertStringIncludes(block, "شراء 54.2634");
  assertStringIncludes(block, "بيع 54.4034");
  assertStringIncludes(block, "2026-12-14");
  assertStringIncludes(block, "السعر الرسمي");
  assertEquals(block.includes("النهارده"), false);
});

Deno.test("currency_rates: with no extract key the search index is the reader, and the reading says so", async () => {
  const { deps: value, asked } = searchOnly({ [CBE_OFFICIAL_URL]: OFFICIAL_PAGE });
  const reading = await readCurrencyRates("USD", value);
  assertEquals(reading.ok, true);
  assertEquals(reading.basis, "official");
  assertEquals(reading.reader, "search");
  assertEquals(reading.quote?.buy, 54.2634);
  assertEquals(asked, [CBE_OFFICIAL_URL]);
  assertStringIncludes(currencyFactsBlock(reading), "فهرس البحث");
});

Deno.test("currency_rates: the extract path is preferred when both readers are available", async () => {
  const { deps: value, asked } = deps({ [CBE_OFFICIAL_URL]: OFFICIAL_PAGE });
  const searched: string[] = [];
  const reading = await readCurrencyRates("USD", {
    ...value,
    search: ({ url }) => {
      searched.push(url);
      return Promise.resolve(MARKET_PAGE);
    },
  });
  assertEquals(reading.reader, "extract");
  assertEquals(reading.basis, "official");
  assertEquals(searched, []);
  assertEquals(asked.includes(CBE_OFFICIAL_URL), true);
});

Deno.test("currency_rates: an extract that comes back empty falls through to the index, and the reader changes", async () => {
  const { deps: value } = deps({ [CBE_OFFICIAL_URL]: null });
  const reading = await readCurrencyRates("USD", {
    ...value,
    search: ({ url }) => Promise.resolve(url === CBE_OFFICIAL_URL ? OFFICIAL_PAGE : null),
  });
  assertEquals(reading.ok, true);
  assertEquals(reading.reader, "search");
  assertEquals(reading.basis, "official");
});

Deno.test("currency_rates: a robots refusal is final, and is not answered out of the index", async () => {
  const { deps: value } = deps({ [CBE_OFFICIAL_URL]: OFFICIAL_PAGE }, { robots: "User-agent: *\nDisallow: /en/" });
  const searched: string[] = [];
  const reading = await readCurrencyRates("USD", {
    ...value,
    search: ({ url }) => {
      searched.push(url);
      return Promise.resolve(OFFICIAL_PAGE);
    },
  });
  assertEquals(reading.ok, false);
  assertEquals(reading.reason, "not_permitted");
  assertEquals(searched, []);
});

Deno.test("currency_rates: the facts carry which page and which reader, on an answer and on a no-rate", async () => {
  const { deps: value } = deps({ [CBE_OFFICIAL_URL]: OFFICIAL_PAGE });
  const facts = currencyFacts(await readCurrencyRates("USD", value));
  assertEquals(facts.basis, "official");
  assertEquals(facts.reader, "extract");
  assertEquals(facts.buy, 54.2634);
  assertEquals(facts.rate_date, "2026-12-14");
  assertEquals(facts.is_today, false);

  const { deps: market } = deps({ [CBE_OFFICIAL_URL]: null, [CBE_MARKET_URL]: MARKET_PAGE });
  const marketFacts = currencyFacts(await readCurrencyRates("USD", market));
  assertEquals(marketFacts.basis, "market");
  assertEquals(marketFacts.buy, 54.2711);

  const { deps: none } = deps({ [CBE_OFFICIAL_URL]: null, [CBE_MARKET_URL]: null });
  const emptyFacts = currencyFacts(await readCurrencyRates("USD", none));
  assertEquals(emptyFacts.ok, false);
  assertEquals(emptyFacts.basis, null);
  assertEquals(emptyFacts.reader, null);
  assertEquals(emptyFacts.buy, null);
});

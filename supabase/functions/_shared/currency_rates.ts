/**
 * The dollar rate for Egypt: the Central Bank's own published number, with the date the page gives it.
 *
 * The question this answers is «الدولار بكام النهارده». It is a money answer, so it is held to the same
 * rule fuel.prices is held to: no number that cannot be pointed at, on a page whose permission we
 * could read, with the date the number belongs to printed by the page itself.
 *
 * Why the page is read through a service and not by us: `www.cbe.org.eg` refuses our own user agent on
 * every path, including `robots.txt` - HTTP 200 with a "Request Rejected" page, 269 bytes, for
 * `suly-egypt-grounding/1.0` and for `Mozilla/5.0 (compatible; smsm-ai/1.0)` alike, while the same URL
 * answers a full browser user agent with 126 KB of the real page. Presenting as a browser to get past
 * that is exactly what this codebase refuses to do, so the bytes are fetched by the search service the
 * product already pays for (Tavily's extract endpoint), and everything that decides whether a number
 * may be spoken happens here. If the service is refused too, the answer is that there is no rate - the
 * refusal is the answer.
 *
 * Two CBE pages, and they are different facts rather than two opinions:
 *   - `cbe-exchange-rates` prints "CBE Official Exchange rates ... Rates for Date: DD/MM/YYYY". That is
 *     the official rate, and it is the one she speaks.
 *   - `exchange-rates` prints "Average Market Rate in EGP <date>". It is only used when the official
 *     page cannot be read, and then it is labelled as the market average, never as the official rate.
 * The third page (`markets/foreign-exchange`, a weighted average) is deliberately not read: a third
 * number for one question is noise, not evidence.
 *
 * The rules, in the order they bind:
 *   1. The date spoken is the rate date printed on the page, never the fetch time and never the page's
 *      "Last Updated" stamp.
 *   2. No rate date, no rate. A page that prints numbers but nothing that dates them produces nothing.
 *   3. «النهارده» is never said unless the page's own date is today in Cairo.
 *   4. A stored dated reading may answer when a fresh read fails, and it says how old it is.
 *   5. Buy and sell are both spoken, named: a single number is not what a bank quotes.
 */

import { isAllowedByRobots } from "./fuel_prices.ts";

export const CBE_OFFICIAL_URL = "https://www.cbe.org.eg/en/economic-research/statistics/cbe-exchange-rates";
export const CBE_MARKET_URL = "https://www.cbe.org.eg/en/economic-research/statistics/exchange-rates";
export const CBE_ROBOTS_URL = "https://www.cbe.org.eg/robots.txt";

/**
 * Who is asking, for the robots decision. It is the client the search service presents, but the rules
 * that apply to it are the `*` group, which is the only group CBE publishes; the string is recorded so
 * a named group would be honoured the day CBE adds one.
 */
const READER_AGENT = "suly-egypt-grounding/1.0 (+https://suly.cloud)";
/** What to ask a search index for, per page: the page's own subject, not his sentence. */
const CBE_OFFICIAL_QUERY = "Central Bank of Egypt official exchange rates US Dollar EGP";
const CBE_MARKET_QUERY = "Central Bank of Egypt average market rate EGP US Dollar";

const CACHE_KEY = "currency_rates_cache";
const ROBOTS_CACHE_KEY = "currency_robots_cache";
/** Six hours: a rate is published once a business day, and an evening question must not read a page
 *  fetched at dawn. At most four reads a day per account. */
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const ROBOTS_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type CurrencyCode = "USD" | "EUR" | "GBP" | "SAR" | "AED" | "KWD" | "JOD" | "CNY";

export interface CurrencyQuote {
  code: CurrencyCode;
  /** The page's own name for it, so the sentence she says matches the source. */
  name: string;
  buy: number;
  sell: number;
}

export interface CurrencyReading {
  ok: boolean;
  reason?: "unreadable" | "no_rate" | "no_date" | "not_permitted";
  /** Which CBE page the numbers came from. `market` is never spoken as the official rate. */
  basis: "official" | "market" | null;
  /**
   * How the page was read: `extract` is the page fetched for us at that URL, `search` is a result's raw
   * content out of a search index. Recorded on every reading, because the two can disagree and a later
   * reader that cannot tell them apart will eventually present one as the other.
   */
  reader: "extract" | "search" | null;
  quote: CurrencyQuote | null;
  /** The rate date the page prints, ISO. This is the date she speaks; it is never the fetch time. */
  rateDate: string | null;
  /** The same date in the page's own words, for quoting. */
  rateDateText: string | null;
  /** True only when the page's own date is today in Cairo. */
  isToday: boolean;
  source: string;
  readAt: string;
  fromCache?: boolean;
  cacheAgeDays?: number;
}

/** The rows the two CBE pages print, by the page's own label. */
const CURRENCIES: ReadonlyArray<{ code: CurrencyCode; name: string; label: RegExp }> = [
  { code: "USD", name: "الدولار الأمريكي", label: /US\s*Dollar/i },
  { code: "EUR", name: "اليورو", label: /\bEuro\b/i },
  { code: "GBP", name: "الجنيه الإسترليني", label: /Pound\s*Sterling/i },
  { code: "SAR", name: "الريال السعودي", label: /Saudi\s*Riyal/i },
  { code: "AED", name: "الدرهم الإماراتي", label: /UAE\s*Dirham/i },
  { code: "KWD", name: "الدينار الكويتي", label: /Kuwaiti\s*Dinar/i },
  { code: "JOD", name: "الدينار الأردني", label: /Jordanian\s*Dinar/i },
  { code: "CNY", name: "اليوان الصيني", label: /Chinese\s*[Yy]uan/i },
];

/**
 * The currency the model asked for, from the argument it passed.
 *
 * This is argument normalisation, not intent detection: the model has already decided the question is
 * about a rate and named the currency; all that happens here is that «دولار» and "usd" become USD, and
 * an argument nobody recognises becomes the dollar, which is what the question means when it names no
 * currency at all.
 */
export function currencyCodeFor(requested: unknown): CurrencyCode {
  const value = String(requested ?? "").trim().toLowerCase();
  if (!value) return "USD";
  const table: Array<[CurrencyCode, RegExp]> = [
    ["USD", /usd|dollar|دولار/],
    ["EUR", /eur|euro|يورو/],
    ["GBP", /gbp|sterling|pound|استرليني|إسترليني/],
    ["SAR", /sar|saudi|سعودي/],
    ["AED", /aed|dirham|درهم|امارات|إمارات/],
    ["KWD", /kwd|kuwaiti|كويتي/],
    ["JOD", /jod|jordanian|أردني|اردني/],
    ["CNY", /cny|yuan|يوان|صيني/],
  ];
  for (const [code, pattern] of table) {
    if (pattern.test(value)) return code;
  }
  return "USD";
}

function normalizeDigits(value: string): string {
  return value
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    // The Arabic decimal separator, so «٥٤٫٢٦٣٤» is one number rather than 54 and 2634 in a row.
    .replace(/\u066B/g, ".")
    .replace(/\u066C/g, ",");
}

function plain(text: string): string {
  return normalizeDigits(text).replace(/[ \t\u00a0]+/g, " ");
}

/** The two numbers that follow a currency's label, or null when the row is not on the page. */
function quoteFor(text: string, spec: { code: CurrencyCode; name: string; label: RegExp }): CurrencyQuote | null {
  const finder = new RegExp(spec.label.source, "g");
  let hit: RegExpExecArray | null;
  while ((hit = finder.exec(text)) !== null) {
    // A window, not the rest of the page: a row that reaches further starts reading the next currency.
    const window = text.slice(hit.index, hit.index + 60);
    const numbers = [...window.matchAll(/\d+(?:[.,]\d+)?/g)]
      .map((match) => Number(match[0].replace(",", ".")))
      .filter((value) => Number.isFinite(value) && value > 0 && value < 100000);
    // The label itself carries no digits except "Japanese Yen 100", which is not in this table.
    if (numbers.length < 2) continue;
    const [buy, sell] = numbers;
    // A quote is a buy and a sell of the same thing: two sides an order of magnitude apart are a
    // parsing failure - a decimal separator lost, a row read across - not a rate.
    if (!(sell >= buy && sell <= buy * 1.5)) continue;
    return { code: spec.code, name: spec.name, buy, sell };
  }
  return null;
}

export interface ParsedCbePage {
  quotes: CurrencyQuote[];
  /** ISO date printed by the page as the rate date, or null when the page does not print one. */
  rateDate: string | null;
  rateDateText: string | null;
}

function isoFromDmy(day: string, month: string, year: string): string | null {
  const d = Number(day);
  const m = Number(month);
  const y = Number(year);
  if (!Number.isFinite(d) || !Number.isFinite(m) || !Number.isFinite(y)) return null;
  if (d < 1 || d > 31 || m < 1 || m > 12 || y < 2000 || y > 2100) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * Everything the page says, as facts. No sentence is built here.
 *
 * The date is taken from the rate label only - "Rates for Date: 14/12/2026" on the official page,
 * "Average Market Rate in EGP 14 Dec 2026" on the market page. The "Last Updated" stamp is the page's
 * own update time and is never read as the rate date: speaking it would be the same wrong number with
 * a plausible date attached.
 */
export function parseCbePage(html: string, basis: "official" | "market"): ParsedCbePage {
  const text = plain(html);
  const quotes: CurrencyQuote[] = [];
  for (const spec of CURRENCIES) {
    const quote = quoteFor(text, spec);
    if (quote) quotes.push(quote);
  }

  let rateDate: string | null = null;
  let rateDateText: string | null = null;
  const official = /Rates\s+for\s+Date\s*:?\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*(\d{4})/i.exec(text);
  if (official) {
    rateDate = isoFromDmy(official[1], official[2], official[3]);
    rateDateText = official[0].replace(/\s+/g, " ").trim();
  } else {
    const market = /Average\s+Market\s+Rate\s+in\s+EGP\s+(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})/i.exec(text);
    if (market) {
      const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
      const month = months.indexOf(market[2].slice(0, 3).toLowerCase()) + 1;
      if (month > 0) rateDate = isoFromDmy(market[1], String(month), market[3]);
      rateDateText = market[0].replace(/\s+/g, " ").trim();
    }
  }
  if (basis === "official" && !official) {
    // An official page without its rate label is not dated, whatever else it prints.
    rateDate = null;
    rateDateText = null;
  }
  return { quotes, rateDate, rateDateText };
}

/** Today's date in Cairo, as ISO. A rate date is a fact about Egypt, not about the server's clock. */
export function cairoToday(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(now);
}

export interface CurrencyCacheStore {
  from(table: string): {
    // deno-lint-ignore no-explicit-any
    select(columns: string): any;
    // deno-lint-ignore no-explicit-any
    upsert(row: Record<string, unknown>, options?: Record<string, unknown>): any;
  };
}

/** The one thing this module needs from the world: a page's text, read by someone allowed to. */
export interface CurrencyDeps {
  /** The page fetched for us at that URL, or null when it could not be read at all. */
  extract?: (url: string) => Promise<string | null>;
  /**
   * The same page out of a search index, for a deployment with no key for the extract path.
   *
   * A search index is not a fetch: the engine built it under its own rules, and asking for a page it
   * already holds is not us fetching that page. That is why the robots decision below is made on the
   * extract path only - it is the one that asks for a specific URL to be fetched now.
   */
  search?: (input: { url: string; query: string }) => Promise<string | null>;
  store?: CurrencyCacheStore | null;
  now?: Date;
}

interface CachedReading {
  savedAt: string;
  reading: CurrencyReading;
}

async function readCache(store: CurrencyCacheStore | null | undefined, key: string): Promise<CachedReading | null> {
  if (!store) return null;
  try {
    const { data } = await store.from("app_settings").select("setting_value").eq("setting_key", key).maybeSingle();
    const raw = (data as { setting_value?: string } | null)?.setting_value;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedReading;
    return parsed?.reading && parsed.savedAt ? parsed : null;
  } catch {
    return null;
  }
}

async function writeCache(store: CurrencyCacheStore | null | undefined, key: string, reading: CurrencyReading): Promise<void> {
  if (!store || !reading.ok) return;
  try {
    await store.from("app_settings").upsert(
      { setting_key: key, setting_value: JSON.stringify({ savedAt: reading.readAt, reading }), updated_at: reading.readAt },
      { onConflict: "setting_key" },
    );
  } catch {
    // A cache that cannot be written is not a failed read.
  }
}

function withAge(cached: CachedReading, now: Date): CurrencyReading {
  const ageMs = now.getTime() - new Date(cached.savedAt).getTime();
  return {
    ...cached.reading,
    fromCache: true,
    cacheAgeDays: Number.isFinite(ageMs) ? Math.max(0, Math.round(ageMs / 86400000)) : undefined,
  };
}

function noRate(reason: NonNullable<CurrencyReading["reason"]>, readAt: string, source = CBE_OFFICIAL_URL): CurrencyReading {
  return { ok: false, reason, basis: null, reader: null, quote: null, rateDate: null, rateDateText: null, isToday: false, source, readAt };
}

/** robots.txt for this host, read at most once a week through the same reader as the page. */
async function robotsText(deps: CurrencyDeps, now: Date): Promise<string | null> {
  const cached = await readCache(deps.store, ROBOTS_CACHE_KEY);
  const value = (cached?.reading as unknown as { robots?: string } | undefined)?.robots;
  if (value && now.getTime() - new Date(cached!.savedAt).getTime() < ROBOTS_TTL_MS) return value;
  if (!deps.extract) return null;
  const text = await deps.extract(CBE_ROBOTS_URL).catch(() => null);
  if (!text) return null;
  if (deps.store) {
    const record: CurrencyReading = { ...noRate("not_permitted", now.toISOString(), CBE_ROBOTS_URL), ok: true };
    (record as unknown as { robots?: string }).robots = text;
    await writeCache(deps.store, ROBOTS_CACHE_KEY, record);
  }
  return text;
}

/**
 * The reading for one question.
 *
 * A fresh read that fails is not a lost answer when a dated reading is stored: that one carries its own
 * rate date, so it can be spoken honestly with its age. What is never done is inventing a number, or
 * presenting an undated one.
 */
export async function readCurrencyRates(
  currency: CurrencyCode = "USD",
  deps: CurrencyDeps = {},
): Promise<CurrencyReading> {
  const now = deps.now ?? new Date();
  const readAt = now.toISOString();
  const cached = await readCache(deps.store, CACHE_KEY);
  if (cached && now.getTime() - new Date(cached.savedAt).getTime() < CACHE_TTL_MS && cached.reading.ok) {
    return withAge(cached, now);
  }

  if (!deps.extract && !deps.search) return cached ? withAge(cached, now) : noRate("unreadable", readAt);

  // The robots decision belongs to the path that asks for a specific URL to be fetched. With no
  // extract key there is no such request to make, and the index is the engine's own crawl.
  if (deps.extract) {
    const robots = await robotsText(deps, now);
    // Unknown permission is not permission, the same rule the fuel module keeps.
    if (robots === null || !isAllowedByRobots(robots, CBE_OFFICIAL_URL, READER_AGENT)) {
      return cached ? withAge(cached, now) : noRate("not_permitted", readAt);
    }
  }

  /** The page's text by whichever reader is available, and which one it was. */
  const pageText = async (url: string, query: string): Promise<{ text: string; reader: "extract" | "search" } | null> => {
    if (deps.extract) {
      const fetched = await deps.extract(url).catch(() => null);
      if (fetched) return { text: fetched, reader: "extract" };
    }
    if (deps.search) {
      const found = await deps.search({ url, query }).catch(() => null);
      if (found) return { text: found, reader: "search" };
    }
    return null;
  };

  const readPage = async (url: string, basis: "official" | "market"): Promise<CurrencyReading | null> => {
    const page = await pageText(url, basis === "official" ? CBE_OFFICIAL_QUERY : CBE_MARKET_QUERY);
    if (!page) return null;
    const text = page.text;
    const parsed = parseCbePage(text, basis);
    const found = parsed.quotes.find((row) => row.code === currency) ?? null;
    const ok = found !== null && parsed.rateDate !== null;
    // No date, no rate: the quote is dropped rather than carried beside a flag, so a caller that
    // forgets to check `ok` still cannot speak an undated number.
    const quote = ok ? found : null;
    const reading: CurrencyReading = {
      ok,
      reason: parsed.rateDate === null ? "no_date" : found === null ? "no_rate" : undefined,
      basis,
      reader: page.reader,
      quote,
      rateDate: parsed.rateDate,
      rateDateText: parsed.rateDateText,
      isToday: parsed.rateDate !== null && parsed.rateDate === cairoToday(now),
      source: url,
      readAt,
    };
    return reading;
  };

  try {
    const official = await readPage(CBE_OFFICIAL_URL, "official");
    if (official?.ok) {
      await writeCache(deps.store, CACHE_KEY, official);
      return official;
    }
    // The official page was read and had nothing usable, or could not be read at all. The market
    // average is a different fact, so it is only spoken when it is labelled as one.
    const market = await readPage(CBE_MARKET_URL, "market");
    if (market?.ok) {
      await writeCache(deps.store, CACHE_KEY, market);
      return market;
    }
    if (cached) return withAge(cached, now);
    return official ?? market ?? noRate("unreadable", readAt);
  } catch {
    if (cached) return withAge(cached, now);
    return noRate("unreadable", readAt);
  }
}

/**
 * The fact block for one turn: the number, the basis, the date. A list of facts, not a sentence: what
 * she says with them is hers.
 *
 * A reading with no rate date produces no number at all - that is the whole point of the module - and a
 * market average is named as one so it can never be read as the Central Bank's official rate.
 */
/**
 * The reading as facts, for the tool result rather than for the sentence.
 *
 * `basis` and `reader` travel on every answer, including a no-rate: a later step that reads only the
 * data can then see whether it is holding the Bank's official rate, the market average, or a copy out
 * of a search index. Without that, the market average eventually gets quoted as the official rate.
 */
export function currencyFacts(reading: CurrencyReading, currency: CurrencyCode = "USD"): Record<string, unknown> {
  const name = CURRENCIES.find((row) => row.code === currency)?.name ?? "الدولار الأمريكي";
  return {
    currency,
    currency_name: name,
    ok: reading.ok,
    reason: reading.reason ?? null,
    basis: reading.basis,
    reader: reading.reader,
    buy: reading.quote?.buy ?? null,
    sell: reading.quote?.sell ?? null,
    rate_date: reading.rateDate,
    rate_date_text: reading.rateDateText,
    is_today: reading.isToday,
    source: reading.source,
    from_cache: reading.fromCache === true,
    cache_age_days: reading.cacheAgeDays ?? null,
  };
}

export function currencyFactsBlock(reading: CurrencyReading, currency: CurrencyCode = "USD"): string {
  const name = CURRENCIES.find((row) => row.code === currency)?.name ?? "الدولار الأمريكي";
  if (!reading.ok || !reading.quote || reading.rateDate === null) {
    return `سعر ${name}: مفيش رقم متاح. السبب: ${reading.reason ?? "no_rate"}. المصدر: ${reading.source}.`;
  }
  const basis = reading.basis === "market"
    ? "متوسط سوق العملات المعلن من البنك المركزي (مش السعر الرسمي)"
    : "السعر الرسمي المعلن من البنك المركزي المصري";
  const read = reading.reader === "search"
    ? "القراءة دي من نسخة الصفحة اللي في فهرس البحث، مش من قراءة مباشرة للصفحة."
    : "";
  const parts = [
    `${name} ${basis}، بتاريخ ${reading.rateDate}: شراء ${reading.quote.buy} جنيه، بيع ${reading.quote.sell} جنيه.`,
    `المصدر: ${reading.source}.`,
    ...(read ? [read] : []),
  ];
  if (!reading.isToday) {
    parts.push(`التاريخ اللي فوق هو تاريخ النشرة (${reading.rateDateText ?? reading.rateDate})، مش تاريخ السؤال.`);
  }
  if (reading.fromCache) {
    parts.push(`القراءة دي محفوظة من ${reading.cacheAgeDays ?? 0} يوم، والصفحة ما اتقريتش دلوقتي.`);
  }
  return parts.join("\n");
}

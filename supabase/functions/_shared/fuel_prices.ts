/**
 * Fuel and butane prices for Egypt: the one place a number like «بنزين 92 بـ24.50» can come from.
 *
 * Two reasons this module exists.
 *
 * 1. The official page is behind. On 15 Dec 2026 the ministry homepage still showed بنزين 92 at
 *    22.25 while the automatic-pricing committee had moved it to 24.50 at midnight on 9 Dec 2026.
 *    Reading the official page would have made her confidently wrong about money. The ministry stays
 *    the source for the station guide and the pricing mechanism; it is never the source of a price.
 *    Its robots.txt also times out instead of answering, so its permission is unknown, and unknown is
 *    treated as not granted.
 *
 * 2. A price without the decision that set it is a number with no shelf life. Every reading carries
 *    the decision date printed on the page, she says that date, and a page with prices but no readable
 *    date produces no price at all. «النهارده» is never said about a price unless the page says today.
 *
 * Source: https://www.masrawy.com/fuel-prices. A dated page that carries the committee's decision, the
 * date of the decision, the previous price and the date the prices hold until. Its robots.txt
 * disallows `*.aspx*` only, which this path does not match. Named-bot allowances on other outlets
 * (youm7 lists ClaudeBot and PerplexityBot) belong to those bots and are not ours: a plain fetch under
 * our own user agent either works or is refused, and a refusal is the answer, never a different user
 * agent.
 *
 * The only hardcoded numbers in this file are the two hotlines, marked where they sit.
 */

export const FUEL_PAGE_URL = "https://www.masrawy.com/fuel-prices";
export const FUEL_ROBOTS_URL = "https://www.masrawy.com/robots.txt";

const USER_AGENT = "suly-egypt-grounding/1.0 (+https://suly.cloud)";
const CACHE_KEY = "fuel_prices_cache";
const ROBOTS_CACHE_KEY = "fuel_robots_cache";
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface FuelItem {
  /** The product as the page names it, short enough to be spoken. */
  product: string;
  price: number;
  unit: string;
}

export interface FuelReading {
  ok: boolean;
  /** Why there is no price, when there is none. */
  reason?: "unreadable" | "no_prices" | "no_date" | "not_permitted";
  items: FuelItem[];
  /**
   * The date of the pricing decision as printed on the page, e.g. «10 ديسمبر 2026». This is the date
   * she speaks. It is never the fetch time.
   */
  decisionDate: string | null;
  /** When the page says the prices hold until, when it says it. */
  holdsUntil: string | null;
  source: string;
  /** When the page was read, for the cache only. Never spoken as the date of the price. */
  readAt: string;
  fromCache?: boolean;
  cacheAgeDays?: number;
}

interface ProductSpec {
  label: RegExp;
  product: string;
  defaultUnit: string;
}

const PRODUCTS: ReadonlyArray<ProductSpec> = [
  { label: /بنزين\s*95/, product: "بنزين 95", defaultUnit: "جنيه/لتر" },
  { label: /بنزين\s*92/, product: "بنزين 92", defaultUnit: "جنيه/لتر" },
  { label: /بنزين\s*80/, product: "بنزين 80", defaultUnit: "جنيه/لتر" },
  { label: /(?:ال)?سولار/, product: "السولار", defaultUnit: "جنيه/لتر" },
  { label: /غاز\s*تموين\s*السيارات/, product: "غاز تموين السيارات", defaultUnit: "جنيه/م³" },
  { label: /البوتاجاز\s*المنزلي/, product: "أسطوانة البوتاجاز المنزلي 12.5 كجم", defaultUnit: "جنيه" },
  { label: /البوتاجاز\s*التجاري/, product: "أسطوانة البوتاجاز التجاري 25 كجم", defaultUnit: "جنيه" },
];

/**
 * The hotlines. These two numbers are typed here and nowhere else, and they are the only hardcoded
 * numbers in this file: a phone number cannot be read from a page at the moment it is needed, and a
 * hotline read from a search snippet is a hotline nobody verified. Both were read from the operator's
 * own page, petrogas.com.eg/ar/home/getpage/hotline, on 15 Dec 2026.
 */
export const FUEL_HOTLINES: ReadonlyArray<{ what: string; number: string; source: string }> = [
  { what: "شكاوى أسطوانات البوتاجاز", number: "19096", source: "petrogas.com.eg" },
  { what: "غرفة الطوارئ بالمركز الرئيسي (بتروجاس)", number: "01558946822", source: "petrogas.com.eg" },
];

/** Arabic-Indic digits to ASCII, so one price regex reads every rendering of the same page. */
function normalizeDigits(value: string): string {
  return value
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0));
}

function htmlToText(html: string): string {
  return normalizeDigits(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;|&#160;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"')
      .replace(/&#x2F;|&#47;/g, "/")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">"),
  ).replace(/[ \t\u00a0]+/g, " ");
}

/** The text that follows a phrase on the page, bounded, or null when the phrase is not there. */
function after(text: string, phrase: string, span = 70): string | null {
  const at = text.indexOf(phrase);
  if (at < 0) return null;
  return text.slice(at + phrase.length, at + phrase.length + span).trim();
}

/** «10 ديسمبر 2026» out of a fragment, or null. A day, a month name, a four-digit year. */
function dateFrom(fragment: string | null): string | null {
  if (!fragment) return null;
  const match = /(\d{1,2}\s+[\u0621-\u064a]{3,12}\s+\d{4})/.exec(fragment);
  return match ? match[1].replace(/\s+/g, " ") : null;
}

function unitIn(window: string, fallback: string): string {
  if (/\/\s*لتر/.test(window)) return "جنيه/لتر";
  if (/\/\s*م\s*[³3]/.test(window)) return "جنيه/م³";
  if (/\/\s*(?:أسطوانة|اسطوانة)/.test(window)) return "جنيه/أسطوانة";
  return fallback;
}

/**
 * The price that follows a product label. The page prints the current price first and the previous
 * one after it («+2.50 كان 24»), so the first number carrying a currency word wins.
 */
function priceFor(text: string, spec: ProductSpec): FuelItem | null {
  const finder = new RegExp(spec.label.source, "g");
  let hit: RegExpExecArray | null;
  while ((hit = finder.exec(text)) !== null) {
    // «والسولار» inside «البنزين والسولار» is a mention, not a row: a label that starts inside a word
    // is skipped, so a headline above the table cannot lend its neighbour's price to this product.
    if (hit.index > 0 && /[\u0621-\u064a]/.test(text[hit.index - 1])) continue;
    // The price sits within a few characters of its own label. A window that reaches further starts
    // reading the next row, which is how a price ends up under the wrong product.
    const window = text.slice(hit.index, hit.index + 45);
    const price = /(\d+(?:[.,]\d+)?)\s*(?:جنيه|جنية|ج\.م)/.exec(window);
    if (!price) continue;
    const value = Number(price[1].replace(",", "."));
    if (!Number.isFinite(value) || value <= 0 || value > 100000) continue;
    return { product: spec.product, price: value, unit: unitIn(window.slice(price.index), spec.defaultUnit) };
  }
  return null;
}

export interface ParsedFuelPage {
  items: FuelItem[];
  decisionDate: string | null;
  holdsUntil: string | null;
}

/**
 * Everything the page says about prices, as facts. No sentence is built here: the numbers, the unit and
 * the decision date go to her, and she says them.
 */
export function parseFuelPage(html: string): ParsedFuelPage {
  const text = htmlToText(html);
  const items: FuelItem[] = [];
  for (const spec of PRODUCTS) {
    const item = priceFor(text, spec);
    if (item) items.push(item);
  }
  // Only a decision date counts. The page's own update timestamp is not the date of the decision, and
  // speaking it as one would be the same wrong number with a plausible date attached.
  const decisionDate = dateFrom(after(text, "آخر قرار رسمي"))
    ?? dateFrom(after(text, "آخر تغيير في الأسعار"));
  const holdsUntil = dateFrom(after(text, "ثابتة حتى"));
  return { items, decisionDate, holdsUntil };
}

export interface FuelFetchLike {
  (input: string, init?: Record<string, unknown>): Promise<Response>;
}

/**
 * The slice of the Supabase client this module needs. Deliberately loose at the builder: the real
 * client's query builder is a thenable with its own generics, and a stricter shape here would only push
 * a cast into the router.
 */
export interface FuelCacheStore {
  from(table: string): {
    // deno-lint-ignore no-explicit-any
    select(columns: string): any;
    // deno-lint-ignore no-explicit-any
    upsert(row: Record<string, unknown>, options?: Record<string, unknown>): any;
  };
}

/**
 * robots.txt, read the way the standard says to read it (RFC 9309).
 *
 * The rules are patterns, and a pattern is a prefix match unless it ends in `$`; `*` matches any run of
 * characters. So masrawy's `Disallow: *.aspx*` is not "no page under this host": it matches any path
 * that contains `.aspx`, which is why `/fuel-prices` is allowed and `/fuel-prices.aspx` is not.
 *
 * The group that applies is the most specific one naming a user agent that appears in ours, or `*` when
 * no group names us. Between two matching rules the longer pattern wins, and on a tie Allow wins.
 */
export interface RobotsRule {
  allow: boolean;
  pattern: string;
}

export function parseRobots(text: string): Array<{ agents: string[]; rules: RobotsRule[] }> {
  const groups: Array<{ agents: string[]; rules: RobotsRule[] }> = [];
  let current: { agents: string[]; rules: RobotsRule[] } | null = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (field === "user-agent") {
      // A user-agent line after rules starts a new group; after another user-agent it adds to the same.
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (field === "disallow" || field === "allow") {
      // `Disallow:` with no value is "nothing disallowed", not a rule matching everything.
      if (value === "") continue;
      current.rules.push({ allow: field === "allow", pattern: value });
    }
  }
  return groups;
}

function robotsPatternMatches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$");
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const escaped = body.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\*/g, ".*");
  const expression = new RegExp(`^${escaped}${anchored ? "$" : ""}`);
  return expression.test(path);
}

/** Whether robots.txt allows this exact URL for this user agent. Unknown text means not allowed. */
export function isAllowedByRobots(robotsText: string, url: string, userAgent: string): boolean {
  let path: string;
  try {
    const parsed = new URL(url);
    path = `${parsed.pathname}${parsed.search}`;
  } catch {
    return false;
  }
  const groups = parseRobots(robotsText);
  const ourAgent = userAgent.toLowerCase();
  const named = groups.filter((group) => group.agents.some((agent) => agent !== "*" && ourAgent.includes(agent)));
  const group = named.length > 0 ? named[named.length - 1] : groups.find((candidate) => candidate.agents.includes("*"));
  if (!group) return true;
  let best: { allow: boolean; length: number } | null = null;
  for (const rule of group.rules) {
    if (!robotsPatternMatches(rule.pattern, path)) continue;
    if (!best || rule.pattern.length > best.length || (rule.pattern.length === best.length && rule.allow)) {
      best = { allow: rule.allow, length: rule.pattern.length };
    }
  }
  return best ? best.allow : true;
}

interface CachedReading {
  savedAt: string;
  reading: FuelReading;
}

async function readCache(store: FuelCacheStore | null | undefined, key: string = CACHE_KEY): Promise<CachedReading | null> {
  if (!store) return null;
  try {
    const { data } = await store.from("app_settings").select("setting_value").eq("setting_key", key).maybeSingle();
    const raw = (data as { setting_value?: string } | null)?.setting_value;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedReading;
    if (!parsed?.reading || !parsed.savedAt) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function writeCache(store: FuelCacheStore | null | undefined, reading: FuelReading, key: string = CACHE_KEY): Promise<void> {
  if (!store || !reading.ok) return;
  try {
    await store.from("app_settings").upsert(
      { setting_key: key, setting_value: JSON.stringify({ savedAt: reading.readAt, reading }), updated_at: reading.readAt },
      { onConflict: "setting_key" },
    );
  } catch {
    // A cache that cannot be written is not a failed read. The next turn reads the page again.
  }
}

function noPrice(reason: NonNullable<FuelReading["reason"]>, readAt: string): FuelReading {
  return { ok: false, reason, items: [], decisionDate: null, holdsUntil: null, source: FUEL_PAGE_URL, readAt };
}

/** robots.txt for this host, read at most once a week. Null means it could not be read at all. */
async function robotsText(
  store: FuelCacheStore | null | undefined,
  fetchImpl: FuelFetchLike,
  now: Date,
): Promise<string | null> {
  const cached = await readCache(store, ROBOTS_CACHE_KEY);
  const value = (cached?.reading as unknown as { robots?: string } | undefined)?.robots;
  if (value && now.getTime() - new Date(cached!.savedAt).getTime() < CACHE_TTL_MS) return value;
  try {
    const response = await fetchImpl(FUEL_ROBOTS_URL, { headers: { "User-Agent": USER_AGENT, Accept: "text/plain" } });
    if (!response.ok) return null;
    const text = await response.text();
    if (!store) return text;
    const record: FuelReading = {
      ok: true,
      items: [],
      decisionDate: null,
      holdsUntil: null,
      source: FUEL_ROBOTS_URL,
      readAt: now.toISOString(),
    };
    // The robots text rides in the same cached envelope as a reading, so one table holds both.
    (record as unknown as { robots?: string }).robots = text;
    await writeCache(store, record, ROBOTS_CACHE_KEY);
    return text;
  } catch {
    return null;
  }
}

function cachedReading(cached: CachedReading, now: Date): FuelReading {
  const ageMs = now.getTime() - new Date(cached.savedAt).getTime();
  return {
    ...cached.reading,
    fromCache: true,
    cacheAgeDays: Number.isFinite(ageMs) ? Math.max(0, Math.round(ageMs / 86400000)) : undefined,
  };
}

/**
 * The page, read at most once a week, and never turned into a price it cannot date.
 *
 * A fresh read that fails is not a lost answer when a dated reading is already stored: the stored one
 * carries its own decision date, so it can still be spoken honestly, and `cacheAgeDays` says how old
 * it is.
 */
export async function readFuelPrices(deps: {
  store?: FuelCacheStore | null;
  fetchImpl?: FuelFetchLike;
  now?: Date;
} = {}): Promise<FuelReading> {
  const now = deps.now ?? new Date();
  const fetchImpl = deps.fetchImpl ?? (fetch as unknown as FuelFetchLike);
  const cached = await readCache(deps.store);
  if (cached && now.getTime() - new Date(cached.savedAt).getTime() < CACHE_TTL_MS && cached.reading.ok) {
    return cachedReading(cached, now);
  }

  const readAt = now.toISOString();
  try {
    // Permission first, and permission is the robots file read under our own user agent. A robots file
    // we cannot read is not a permission: unknown is treated as refused, the same way the ministry's
    // timing-out robots.txt is treated as refused.
    const robots = await robotsText(deps.store, fetchImpl, now);
    if (robots === null || !isAllowedByRobots(robots, FUEL_PAGE_URL, USER_AGENT)) {
      return cached ? cachedReading(cached, now) : noPrice("not_permitted", readAt);
    }
    const response = await fetchImpl(FUEL_PAGE_URL, {
      headers: { "User-Agent": USER_AGENT, "Accept-Language": "ar", Accept: "text/html" },
    });
    if (!response.ok) throw new Error(`status ${response.status}`);
    // A redirect is how a permitted path reaches a disallowed one: the page we actually read is the one
    // the answer is checked against, not the one we asked for.
    const finalUrl = response.url || FUEL_PAGE_URL;
    if (!isAllowedByRobots(robots, finalUrl, USER_AGENT)) {
      return cached ? cachedReading(cached, now) : noPrice("not_permitted", readAt);
    }
    const parsed = parseFuelPage(await response.text());
    const reading: FuelReading = {
      ok: parsed.items.length > 0 && parsed.decisionDate !== null,
      reason: parsed.items.length === 0 ? "no_prices" : parsed.decisionDate === null ? "no_date" : undefined,
      items: parsed.items,
      decisionDate: parsed.decisionDate,
      holdsUntil: parsed.holdsUntil,
      source: FUEL_PAGE_URL,
      readAt,
    };
    if (reading.ok) {
      await writeCache(deps.store, reading);
      return reading;
    }
    return cached ? cachedReading(cached, now) : reading;
  } catch {
    if (cached) return cachedReading(cached, now);
    return {
      ok: false,
      reason: "unreadable",
      items: [],
      decisionDate: null,
      holdsUntil: null,
      source: FUEL_PAGE_URL,
      readAt,
    };
  }
}

/**
 * The fact block for one turn: numbers, unit, decision date, and the hotlines. A list of facts, not a
 * sentence: what she says with them is hers.
 *
 * A reading with no decision date produces no price line at all. A price she cannot date is the one
 * thing this module exists to prevent, so the block says the page could not be dated and stops there.
 */
export function fuelFactsBlock(reading: FuelReading, product?: string | null): string {
  if (!reading.ok || reading.decisionDate === null || reading.items.length === 0) {
    return `أسعار الوقود: مفيش سعر متاح. السبب: ${reading.reason ?? "no_prices"}. المصدر: ${reading.source}.`;
  }
  const wanted = String(product ?? "").trim();
  const items = wanted
    ? reading.items.filter((item) => item.product.includes(wanted))
    : reading.items;
  const shown = items.length > 0 ? items : reading.items;
  const lines = shown.map((item) => `- ${item.product}: ${item.price} ${item.unit}`);
  const parts = [
    `أسعار الوقود في مصر، من قرار لجنة التسعير التلقائي بتاريخ ${reading.decisionDate}. المصدر: ${reading.source}.`,
    ...lines,
  ];
  if (reading.holdsUntil) {
    // A claim about the future is the page's claim, never hers: it is quoted with the page's own date on
    // it, so a reader can see who said it and when.
    parts.push(`الصفحة بتاريخ ${reading.decisionDate} بتقول إن الأسعار ثابتة حتى ${reading.holdsUntil}.`);
  }
  parts.push(
    `التاريخ اللي فوق هو تاريخ القرار، مش لحظة السؤال${reading.fromCache && reading.cacheAgeDays ? ` (الصفحة اتقريت آخر مرة من ${reading.cacheAgeDays} يوم)` : ""}.`,
  );
  // The hotlines are about cylinders, so they belong to a question about cylinders. Attaching them to
  // «البنزين بكام» is noise, and noise in a money answer is how a number gets misread.
  const askedAboutButane = /بوتاجاز|أسطوانة|اسطوانة/.test(wanted) || shown.some((item) => item.product.includes("البوتاجاز"));
  if (askedAboutButane) {
    parts.push(`خطوط ساخنة: ${FUEL_HOTLINES.map((line) => `${line.what} ${line.number}`).join("، ")}.`);
  }
  return parts.join("\n");
}

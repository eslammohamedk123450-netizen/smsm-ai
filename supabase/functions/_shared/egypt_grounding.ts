// Egypt grounding for the Egyptian persona: places, prayer times and prices.
//
// The rule this module exists for: the assistant never states an Egyptian
// number or place it did not get from here. Prices, prayer times and coordinates
// come from live sources at request time, and every block it builds carries the
// source URL and the moment it was read, so the answer can be checked.
//
// Sources, all free and none metered by us:
//   - Prayer times: Aladhan (api.aladhan.com), no key, method 5 is the Egyptian
//     General Authority of Survey. Free for non-commercial and commercial use.
//   - Places: OpenStreetMap Nominatim for coordinates, no key, usage policy
//     requires a real User-Agent and at most one request per second. The local
//     gazetteer below answers "which governorate" without any network call.
//   - Prices: Tavily search, using the key the platform already holds, pointed
//     at Egyptian sources. It returns snippets and URLs; it never returns a
//     number this module asserts as fact on its own.

import { priceSubjectFor } from "./price_subject.ts";

export interface EgyptPlace {
  query: string;
  name: string;
  governorate: string | null;
  latitude: number | null;
  longitude: number | null;
  source: string;
}

export interface EgyptPrayerTimes {
  place: EgyptPlace;
  date: string;
  timezone: string;
  method: string;
  timings: Record<string, string>;
  source: string;
}

export interface EgyptPriceHit {
  title: string;
  url: string;
  snippet: string;
  /**
   * The date the search says the page was published, as YYYY-MM-DD, or null when it says none.
   *
   * This field is the fix for a live sentence: «الدولار بكام النهاردة؟» was answered with 52.49 and then
   * «والنهاردة الأحد 15 مارس 2026» on 16 December. Every priced line in the block carried a price, a title
   * and a url and no date at all, so the one thing the question asked for - today - had nothing behind it,
   * and the answer supplied a date from nowhere. A date is a fact like a price: it is on the line or it is
   * not stated.
   */
  published: string | null;
}

export interface EgyptGrounding {
  block: string;
  sources: string[];
  /**
   * The priced rows the block offers, in the shape the sources line reads.
   *
   * A price answer's numbers do not come from a tool call: this block is built before the model is asked,
   * so the turn's evidence is empty and the code-rendered sources line had nothing to write from. Measured
   * on v473, 16 Dec: a dollar answer gave 52.49 with no sources line at all, while a search answer on the
   * same build carried one. The same rows the block shows are the rows the line is written from, so a price
   * with no source and a date with no source stop being two different defects.
   */
  rows?: Array<{ url: string; title: string; published: string }>;
  kind: "prayer" | "price" | "place";
  /**
   * The prices the block offers, each with the page it came from.
   *
   * The block is prose the model reads; this is the same list as data, so the answer's sentence can be
   * held against it after the model has written it. A figure the answer states that is not one of these
   * values came from nowhere, and the guard in price_answer.ts drops the sentence instead of shipping a
   * number with no page behind it.
   */
  figures?: Array<{ value: string; url: string }>;
  /**
   * The pages that carried a number and were not offered as a price, with the class each was refused
   * under. The person never hears these classes; the log line does, so a source list that is too thin
   * can be widened from evidence instead of from memory.
   */
  rejected?: Array<{ url: string; kind: PriceSourceKind }>;
}

// Names only, no coordinates: a coordinate typed from memory is exactly the kind
// of invented number this module exists to prevent, so coordinates always come
// from a live lookup.
const GOVERNORATE_CAPITALS: ReadonlyArray<[string, string]> = [
  ["القاهرة", "القاهرة"],
  ["الجيزة", "الجيزة"],
  ["الإسكندرية", "الإسكندرية"],
  ["الدقهلية", "المنصورة"],
  ["الشرقية", "الزقازيق"],
  ["القليوبية", "بنها"],
  ["كفر الشيخ", "كفر الشيخ"],
  ["الغربية", "طنطا"],
  ["المنوفية", "شبين الكوم"],
  ["البحيرة", "دمنهور"],
  ["دمياط", "دمياط"],
  ["بورسعيد", "بورسعيد"],
  ["الإسماعيلية", "الإسماعيلية"],
  ["السويس", "السويس"],
  ["شمال سيناء", "العريش"],
  ["جنوب سيناء", "الطور"],
  ["بني سويف", "بني سويف"],
  ["الفيوم", "الفيوم"],
  ["المنيا", "المنيا"],
  ["أسيوط", "أسيوط"],
  ["سوهاج", "سوهاج"],
  ["قنا", "قنا"],
  ["الأقصر", "الأقصر"],
  ["أسوان", "أسوان"],
  ["البحر الأحمر", "الغردقة"],
  ["الوادي الجديد", "الخارجة"],
  ["مطروح", "مرسى مطروح"],
];

// Cities, markaz and the districts people actually name when they say where they
// are. Values are the governorate they belong to.
const CITY_TO_GOVERNORATE: ReadonlyArray<[string, string]> = [
  // الدقهلية
  ["المنصورة", "الدقهلية"], ["ميت غمر", "الدقهلية"], ["دكرنس", "الدقهلية"], ["أجا", "الدقهلية"],
  ["شربين", "الدقهلية"], ["بلقاس", "الدقهلية"], ["طلخا", "الدقهلية"], ["نبروه", "الدقهلية"],
  ["منية النصر", "الدقهلية"], ["تمي الأمديد", "الدقهلية"], ["الجمالية", "الدقهلية"], ["المطرية", "الدقهلية"],
  ["بني عبيد", "الدقهلية"], ["الكردي", "الدقهلية"], ["ميت سلسيل", "الدقهلية"], ["جمصة", "الدقهلية"],
  // الشرقية
  ["الزقازيق", "الشرقية"], ["بلبيس", "الشرقية"], ["منيا القمح", "الشرقية"], ["أبو حماد", "الشرقية"],
  ["العاشر من رمضان", "الشرقية"], ["فاقوس", "الشرقية"], ["ههيا", "الشرقية"], ["ديرب نجم", "الشرقية"],
  ["كفر صقر", "الشرقية"], ["أولاد صقر", "الشرقية"], ["الحسينية", "الشرقية"], ["صان الحجر", "الشرقية"],
  ["القرين", "الشرقية"], ["مشتول السوق", "الشرقية"], ["الإبراهيمية", "الشرقية"], ["أبو كبير", "الشرقية"],
  // القليوبية
  ["بنها", "القليوبية"], ["شبرا الخيمة", "القليوبية"], ["القناطر الخيرية", "القليوبية"], ["قليوب", "القليوبية"],
  ["الخانكة", "القليوبية"], ["طوخ", "القليوبية"], ["كفر شكر", "القليوبية"], ["شبين القناطر", "القليوبية"],
  // الغربية
  ["طنطا", "الغربية"], ["المحلة الكبرى", "الغربية"], ["كفر الزيات", "الغربية"], ["زفتى", "الغربية"],
  ["السنطة", "الغربية"], ["بسيون", "الغربية"], ["سمنود", "الغربية"], ["قطور", "الغربية"],
  // المنوفية
  ["شبين الكوم", "المنوفية"], ["منوف", "المنوفية"], ["قويسنا", "المنوفية"], ["أشمون", "المنوفية"],
  ["الباجور", "المنوفية"], ["تلا", "المنوفية"], ["الشهداء", "المنوفية"], ["بركة السبع", "المنوفية"],
  // كفر الشيخ
  ["كفر الشيخ", "كفر الشيخ"], ["دسوق", "كفر الشيخ"], ["فوه", "كفر الشيخ"], ["سيدي سالم", "كفر الشيخ"],
  ["بلطيم", "كفر الشيخ"], ["مصطفى كامل", "كفر الشيخ"], ["قلين", "كفر الشيخ"], ["الحامول", "كفر الشيخ"],
  // البحيرة
  ["دمنهور", "البحيرة"], ["كفر الدوار", "البحيرة"], ["رشيد", "البحيرة"], ["إيتاي البارود", "البحيرة"],
  ["أبو حمص", "البحيرة"], ["إدكو", "البحيرة"], ["المحمودية", "البحيرة"], ["الدلنجات", "البحيرة"],
  ["حوش عيسى", "البحيرة"], ["أبو المطامير", "البحيرة"], ["وادي النطرون", "البحيرة"],
  // دمياط وبورسعيد والإسماعيلية والسويس
  ["دمياط", "دمياط"], ["فارسكور", "دمياط"], ["كفر سعد", "دمياط"], ["رأس البر", "دمياط"],
  ["بورسعيد", "بورسعيد"], ["بورفؤاد", "بورسعيد"],
  ["الإسماعيلية", "الإسماعيلية"], ["فايد", "الإسماعيلية"], ["القنطرة غرب", "الإسماعيلية"], ["أبو صوير", "الإسماعيلية"],
  ["السويس", "السويس"], ["الأربعين", "السويس"], ["عتاقة", "السويس"],
  // سيناء
  ["العريش", "شمال سيناء"], ["بئر العبد", "شمال سيناء"], ["الشيخ زويد", "شمال سيناء"], ["رفح", "شمال سيناء"],
  ["الطور", "جنوب سيناء"], ["شرم الشيخ", "جنوب سيناء"], ["دهب", "جنوب سيناء"], ["نويبع", "جنوب سيناء"],
  ["سانت كاترين", "جنوب سيناء"], ["أبو رديس", "جنوب سيناء"],
  // الصعيد
  ["بني سويف", "بني سويف"], ["الواسطى", "بني سويف"], ["ناصر", "بني سويف"], ["إهناسيا", "بني سويف"],
  ["ببا", "بني سويف"], ["سمسطا", "بني سويف"], ["الفشن", "بني سويف"],
  ["الفيوم", "الفيوم"], ["سنورس", "الفيوم"], ["إطسا", "الفيوم"], ["طامية", "الفيوم"], ["أبشواي", "الفيوم"],
  ["المنيا", "المنيا"], ["ملوي", "المنيا"], ["بني مزار", "المنيا"], ["سمالوط", "المنيا"],
  ["مغاغة", "المنيا"], ["أبو قرقاص", "المنيا"], ["مطاي", "المنيا"], ["دير مواس", "المنيا"], ["العدوة", "المنيا"],
  ["أسيوط", "أسيوط"], ["أبنوب", "أسيوط"], ["أبو تيج", "أسيوط"], ["ديروط", "أسيوط"],
  ["القوصية", "أسيوط"], ["منفلوط", "أسيوط"], ["ساحل سليم", "أسيوط"], ["البداري", "أسيوط"],
  ["سوهاج", "سوهاج"], ["جرجا", "سوهاج"], ["طهطا", "سوهاج"], ["طما", "سوهاج"],
  ["المنشاة", "سوهاج"], ["أخميم", "سوهاج"], ["ساقلته", "سوهاج"], ["البلينا", "سوهاج"],
  ["دار السلام", "سوهاج"], ["مراغة", "سوهاج"], ["جهينة", "سوهاج"],
  ["قنا", "قنا"], ["نجع حمادي", "قنا"], ["قفط", "قنا"], ["دشنا", "قنا"], ["أبو تشت", "قنا"], ["فرشوط", "قنا"], ["الوقف", "قنا"],
  ["الأقصر", "الأقصر"], ["إسنا", "الأقصر"], ["أرمنت", "الأقصر"], ["الطود", "الأقصر"], ["البياضية", "الأقصر"],
  ["أسوان", "أسوان"], ["كوم أمبو", "أسوان"], ["إدفو", "أسوان"], ["دراو", "أسوان"], ["نصر النوبة", "أسوان"],
  // البحر الأحمر والوادي الجديد ومطروح
  ["الغردقة", "البحر الأحمر"], ["سفاجا", "البحر الأحمر"], ["القصير", "البحر الأحمر"], ["مرسى علم", "البحر الأحمر"],
  ["رأس غارب", "البحر الأحمر"], ["شلاتين", "البحر الأحمر"],
  ["الخارجة", "الوادي الجديد"], ["الداخلة", "الوادي الجديد"], ["الفرافرة", "الوادي الجديد"], ["باريس", "الوادي الجديد"],
  ["مرسى مطروح", "مطروح"], ["الحمام", "مطروح"], ["العلمين", "مطروح"], ["سيوة", "مطروح"],
  ["الضبعة", "مطروح"], ["السلوم", "مطروح"], ["سيدي براني", "مطروح"], ["النجيلة", "مطروح"],
  // القاهرة والجيزة: districts and compounds people name instead of the governorate
  ["مدينة نصر", "القاهرة"], ["مصر الجديدة", "القاهرة"], ["المعادي", "القاهرة"], ["حلوان", "القاهرة"],
  ["شبرا", "القاهرة"], ["الزمالك", "القاهرة"], ["المهندسين", "الجيزة"], ["الدقي", "الجيزة"],
  ["العجوزة", "الجيزة"], ["الهرم", "الجيزة"], ["فيصل", "الجيزة"], ["الدور", "الجيزة"],
  ["حدائق الأهرام", "الجيزة"], ["6 أكتوبر", "الجيزة"], ["الشيخ زايد", "الجيزة"], ["حدائق أكتوبر", "الجيزة"],
  ["التجمع الخامس", "القاهرة"], ["التجمع الأول", "القاهرة"], ["القاهرة الجديدة", "القاهرة"],
  ["العبور", "القليوبية"], ["مدينتي", "القاهرة"], ["الرحاب", "القاهرة"], ["الشروق", "القاهرة"], ["بدر", "القاهرة"],
  ["العاصمة الإدارية", "القاهرة"], ["المرج", "القاهرة"], ["عين شمس", "القاهرة"], ["المطرية", "القاهرة"],
  ["العباسية", "القاهرة"], ["وسط البلد", "القاهرة"], ["السيدة زينب", "القاهرة"], ["المقطم", "القاهرة"],
];

const GAZETTEER: ReadonlyArray<[string, string]> = [
  ...GOVERNORATE_CAPITALS.map(([governorate, capital]): [string, string] => [capital, governorate]),
  ...CITY_TO_GOVERNORATE,
];

const DIACRITICS = /[\u064B-\u065F\u0670\u06D6-\u06ED]/g;

/** Same spelling everywhere: unify alef/ya/ta-marbuta and drop diacritics and the article. */
export function normalizeEgyptianName(value: string): string {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(DIACRITICS, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .toLowerCase();
}

function stripArticle(value: string): string {
  return value.replace(/^ال/u, "");
}

/** Which governorate a place name belongs to, without any network call. */
export function governorateForPlace(query: string): { place: string; governorate: string } | null {
  const needle = stripArticle(normalizeEgyptianName(query));
  if (!needle) return null;
  let best: { place: string; governorate: string; score: number } | null = null;
  for (const [place, governorate] of GAZETTEER) {
    const haystack = stripArticle(normalizeEgyptianName(place));
    const inQuery = needle === haystack || needle.includes(haystack) || haystack.includes(needle);
    if (!inQuery) continue;
    const score = haystack.length;
    if (!best || score > best.score) best = { place, governorate, score };
  }
  return best ? { place: best.place, governorate: best.governorate } : null;
}

export interface EgyptFetchLike {
  (input: string, init?: Record<string, unknown>): Promise<Response>;
}

const NOMINATIM = "https://nominatim.openstreetmap.org/search";
const ALADHAN = "https://api.aladhan.com/v1/timings";
const TAVILY = "https://api.tavily.com/search";
// One string for the reader and for the gate that checks the same page: two strings that must agree are
// one string, and the hour they disagree in is the hour a correct reply is called red.
import { PAGE_USER_AGENT } from "./price_numbers.mjs";
const USER_AGENT = PAGE_USER_AGENT;

/** Coordinates for a place name, from OpenStreetMap. The gazetteer only names the governorate. */
export async function geocodeEgyptPlace(query: string, fetchImpl: EgyptFetchLike): Promise<EgyptPlace | null> {
  const local = governorateForPlace(query);
  const url = `${NOMINATIM}?q=${encodeURIComponent(query)}&countrycodes=eg&format=jsonv2&accept-language=ar&limit=1`;
  try {
    const response = await fetchImpl(url, { headers: { "User-Agent": USER_AGENT, "Accept": "application/json" } });
    if (!response.ok) return local ? { query, name: local.place, governorate: local.governorate, latitude: null, longitude: null, source: "gazetteer" } : null;
    const rows = await response.json().catch(() => null) as Array<Record<string, unknown>> | null;
    const hit = Array.isArray(rows) ? rows[0] : null;
    if (!hit) return local ? { query, name: local.place, governorate: local.governorate, latitude: null, longitude: null, source: "gazetteer" } : null;
    const latitude = Number(hit.lat);
    const longitude = Number(hit.lon);
    const display = String(hit.display_name ?? "");
    // Nominatim's Arabic display name ends with the governorate for Egyptian places.
    const displayGovernorate = GOVERNORATE_CAPITALS
      .map(([governorate]) => governorate)
      .find((governorate) => normalizeEgyptianName(display).includes(normalizeEgyptianName(governorate)));
    return {
      query,
      name: display.split(",")[0]?.trim() || local?.place || query,
      governorate: displayGovernorate ?? local?.governorate ?? null,
      latitude: Number.isFinite(latitude) ? latitude : null,
      longitude: Number.isFinite(longitude) ? longitude : null,
      source: "openstreetmap.org (Nominatim)",
    };
  } catch {
    return local ? { query, name: local.place, governorate: local.governorate, latitude: null, longitude: null, source: "gazetteer" } : null;
  }
}

function aladhanDate(date: Date): string {
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${day}-${month}-${date.getFullYear()}`;
}

/**
 * Prayer times for a resolved place. Method 5 is the Egyptian General Authority
 * of Survey, which is what Egyptian mosques publish, so the answer matches the
 * local timetable instead of a generic calculation.
 */
export async function egyptPrayerTimes(
  place: EgyptPlace,
  options: { date?: Date; fetchImpl: EgyptFetchLike },
): Promise<EgyptPrayerTimes | null> {
  const fetchImpl = options.fetchImpl;
  if (typeof fetchImpl !== "function") {
    throw new Error("egyptPrayerTimes needs an injected fetchImpl: prayer times must never read over the live network");
  }
  const date = options.date ?? new Date();
  const when = aladhanDate(date);
  const query = place.latitude !== null && place.longitude !== null
    ? `latitude=${place.latitude}&longitude=${place.longitude}`
    : `city=${encodeURIComponent(place.name)}&country=Egypt`;
  const url = `${ALADHAN}/${when}?${query}&method=5`;
  try {
    const response = await fetchImpl(url, { headers: { Accept: "application/json" } });
    if (!response.ok) return null;
    const payload = await response.json().catch(() => null) as Record<string, any> | null;
    const data = payload?.data;
    const timings = data?.timings;
    if (!timings || typeof timings !== "object") return null;
    const pick = (key: string) => String(timings[key] ?? "").split(" ")[0];
    return {
      place,
      date: when,
      timezone: String(data?.meta?.timezone ?? "Africa/Cairo"),
      method: String(data?.meta?.method?.name ?? "Egyptian General Authority of Survey"),
      timings: {
        Fajr: pick("Fajr"), Sunrise: pick("Sunrise"), Dhuhr: pick("Dhuhr"),
        Asr: pick("Asr"), Maghrib: pick("Maghrib"), Isha: pick("Isha"),
      },
      source: `api.aladhan.com (method 5) ${url}`,
    };
  } catch {
    return null;
  }
}

/** Price snippets from Egyptian sources, through the search key the platform already holds. */
/** Videos and social posts are not a price source: a cooking channel or a reel is not the market. */
const NOT_A_PRICE_SOURCE = /youtube\.com|youtu\.be|tiktok\.com|facebook\.com|instagram\.com|twitter\.com|x\.com/u;
/**
 * What kind of page a priced hit is: would a person take a price from it?
 *
 * Measured on the live build, 16 Dec: «بكام الآيفون 17 في مصر النهاردة؟» came back as
 * «الأسعار بتختلف بين المصادر: من 45,000 جنيه (aboutmsr) لحد 52,000 جنيه (alibaba)». aboutmsr is a
 * price aggregator and alibaba is a marketplace. Neither publishes a price, and both arrived in the
 * same list as anything real, because the only filter here was a social-and-video regex. The
 * instruction that fires on a difference between two numbers then wrote the sentence, so the defect
 * was the condition, not the wording.
 *
 * The judgement is deliberately negative. Only the kinds a person would refuse are named; a host
 * nobody has classified stays `unknown` and is treated as an ordinary page. That is what keeps a
 * shop's own page, a manufacturer's page and an outlet's article usable without this file pretending
 * to know every site in Egypt. The lists grow from measurement, one entry per answer that quoted a
 * page a person would not accept, and never from guessing at domains.
 */
export type PriceSourceKind = "news" | "official" | "aggregator" | "marketplace" | "social" | "unknown";

/** A host, without the www and in lower case, or "" when the url is not one. */
function hostOf(url: string): string {
  try {
    return new URL(String(url ?? "")).host.replace(/^www\./u, "").toLowerCase();
  } catch {
    return "";
  }
}

/** An entry ending in a dot matches every TLD: `amazon.` is amazon.eg and amazon.com both. */
function hostIn(host: string, entries: readonly string[]): boolean {
  return entries.some((entry) => entry.endsWith(".")
    ? host.startsWith(entry) || host.includes(`.${entry}`)
    : host === entry || host.endsWith(`.${entry}`));
}

const SOCIAL_HOSTS: readonly string[] = [
  "youtube.com", "youtu.be", "tiktok.com", "facebook.com", "fb.com", "instagram.com",
  "twitter.com", "x.com", "threads.net", "t.me", "telegram.me", "reddit.com", "pinterest.com",
  "linkedin.com", "snapchat.com",
];
/** A platform that hosts other people's listings is not the seller, and its price is not the price. */
const MARKETPLACE_HOSTS: readonly string[] = [
  "alibaba.com", "aliexpress.", "amazon.", "ebay.", "jumia.", "noon.", "olx.", "dubizzle.",
  "opensooq.", "souq.com", "etsy.com", "carousell.",
  // Listings a price question actually gets back: property portals and car classifieds publish a seller's
  // asking price. The policy already refused them while this list called them "unknown", which means
  // "primary". Found by the domain diff on 20 Dec.
  "aqarmap.com", "bayut.com", "propertyfinder.eg", "mls.com.eg", "contactcars.com", "hatla2ee.com",
];
/** A page that collects other pages' prices and publishes none of its own. */
const AGGREGATOR_HOSTS: readonly string[] = [
  "aboutmsr.com", "yaoota.com", "pricena.", "priceza.", "pricemania.",
];
/** Government, regulators and institutions: a page that states a price as a matter of record. */
const OFFICIAL_HOSTS: readonly string[] = [
  "cbe.org.eg", "capmas.gov.eg", "gov.eg", "presidency.eg", "who.int", "worldbank.org", "imf.org",
  "un.org", "europa.eu", "oecd.org",
];
/** Outlets whose article a person would accept as the report of a price. */
const NEWS_HOSTS: readonly string[] = [
  "youm7.com", "masrawy.com", "elbalad.news", "ahram.org.eg", "almasryalyoum.com",
  "shorouknews.com", "alwafd.news", "dostor.org", "mobtada.com", "masr360.com",
  "alborsanews.com", "amwalalghad.com", "enterprise.press", "aitnews.com", "reuters.com",
  "apnews.com", "bbc.com", "bbc.co.uk", "aljazeera.net", "cnn.com", "skynewsarabia.com",
  "theverge.com", "techcrunch.com", "bloomberg.com",
];

/** What kind of page this is, for the question "would a person take a price from it?". */
export function classifyPriceSource(url: string): PriceSourceKind {
  const host = hostOf(url);
  if (!host) return "unknown";
  if (hostIn(host, SOCIAL_HOSTS)) return "social";
  if (hostIn(host, MARKETPLACE_HOSTS)) return "marketplace";
  if (hostIn(host, AGGREGATOR_HOSTS)) return "aggregator";
  if (/\.gov(?:\.[a-z]{2})?$/u.test(host) || hostIn(host, OFFICIAL_HOSTS)) return "official";
  if (hostIn(host, NEWS_HOSTS)) return "news";
  return "unknown";
}

/**
 * A page a price may be quoted from: an outlet, an official page, or an ordinary page nobody refused.
 *
 * This is the condition the range instruction hangs on. A range is a statement about the market, and
 * a market is only described by pages that publish prices. Two aggregators disagreeing describe
 * nothing, and the sentence that says they disagree is worse than an honest "I could not find a price".
 */
export function isPrimaryPriceSource(url: string): boolean {
  const kind = classifyPriceSource(url);
  return kind === "news" || kind === "official" || kind === "unknown";
}

/**
 * The number inside a piece of text, as it is written: 45000 جنيه, 45,000 EGP, ٤٥٬٠٠٠ جنيه.
 *
 * A price is a number with a currency word beside it. A snippet with no such number is not a price,
 * and a page that carries one is: that distinction is what decides whether a line may be offered to
 * the model as a source, and it is the difference between "the price is not in my sources" and a
 * number with the page it came from.
 */
/**
 * The figures a turn's own search returned, with the page each came from.
 *
 * The guard that holds an answer's price sentences against its sources needs a list of {value, url}.
 * That list used to come from this module's own search, which is a second search the model never read:
 * on 17 Dec a correct answer carrying 53.59 from the turn's web.search was dropped because the block
 * had offered two other numbers, and the row read `rewritten=0 dropped=1 offered=2`. One search per
 * turn means the list has to be built from the pages the model actually saw.
 */
export function figuresFromSearchResults(
  results: ReadonlyArray<Record<string, unknown>>,
): Array<{ value: string; url: string }> {
  const figures: Array<{ value: string; url: string }> = [];
  for (const item of results) {
    const url = typeof item?.url === "string" ? item.url.trim() : "";
    if (!url) continue;
    const title = typeof item?.title === "string" ? item.title : "";
    const content = typeof item?.content === "string" ? item.content : "";
    const value = priceIn(`${title} ${content}`);
    if (value) figures.push({ value, url });
  }
  return figures;
}

export function priceIn(text: string): string | null {
  const ascii = String(text ?? "")
    .replace(/[٠-٩]/gu, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    // The Arabic thousands separator is a digit separator, not a full stop.
    .replace(/[٬،]/gu, ",");
  const match = /(\d[\d.,]{1,12})\s*(?:جنيه|جنية|جنيهًا|ج\.م|EGP|LE|L\.E)/iu.exec(ascii)
    ?? /(?:جنيه|EGP|LE)\s*(\d[\d.,]{1,12})/iu.exec(ascii);
  if (!match) return null;
  const value = String(match[1] ?? "").replace(/[.,]$/u, "").trim();
  return value || null;
}

/**
 * The provider's publication date as YYYY-MM-DD, or null.
 *
 * Two shapes and nothing else. An exact `YYYY-MM-DD` whose calendar date is real, and one explicit RFC-822
 * timestamp with an offset. Everything else is null, and the line then carries no date - which is the whole
 * point: a wrong date on the line licenses the answer to state a wrong date, and the line is what makes a
 * date sayable at all.
 *
 * What the reviewer measured through the first version, and why the parser is this narrow: `new Date()` on
 * arbitrary text reads "2026" as 1 January, "Dec 2026" as 30 November, "16 Dec" as December 2001, and
 * "March 15" as March 2001. A date it invents is worse than a date it drops, because the invented one looks
 * like it came from the page.
 *
 * The RFC-822 day is the day the publisher wrote, not the UTC day it converts to: a page that says 16
 * December is dated the 16th, and converting 00:30 +0300 back to UTC would print the 15th and make the line
 * disagree with the page it cites. The offset is read so the shape is a real timestamp and nothing more.
 */
export function publishedDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(trimmed);
  if (iso) return isRealDay(Number(iso[1]), Number(iso[2]), Number(iso[3])) ? trimmed : null;
  const rfc = /^(?:[A-Za-z]{3},\s*)?(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?\s*(?:[+-](\d{2}):?(\d{2})|(?:GMT|UTC|Z))$/u.exec(trimmed);
  if (!rfc) return null;
  const month = EN_MONTHS[rfc[2].toLowerCase()];
  const day = Number(rfc[1]);
  const year = Number(rfc[3]);
  if (!month || !isRealDay(year, month, day)) return null;
  if (Number(rfc[4]) > 23 || Number(rfc[5]) > 59 || (rfc[6] !== undefined && Number(rfc[6]) > 59)) return null;
  if (rfc[7] !== undefined && (Number(rfc[7]) > 14 || Number(rfc[8]) > 59)) return null;
  return `${rfc[3]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const EN_MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

/** A calendar date that exists: 2026-02-31 and 2026-13-45 are not dates, they are shapes. */
function isRealDay(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || month < 1 || month > 12 || day < 1) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day;
}

/** The query to send for a price: his words, and the two facts that make them a search for Egypt. */
export function priceSearchQuery(text: string, now: Date = new Date()): string {
  const base = String(text ?? "").replace(/\s+/gu, " ").trim().slice(0, 160);
  if (!base) return base;
  const parts = [base];
  if (!/مصر|مصري|Egypt/iu.test(base)) parts.push("مصر");
  const year = String(now.getFullYear());
  if (!base.includes(year)) parts.push(year);
  return parts.join(" ");
}

/** The page behind a hit, as text. A snippet is not the page, so the page is what gets read. */
export async function readPricePage(
  url: string,
  fetchImpl: EgyptFetchLike,
): Promise<{ text: string | null; status: number | null }> {
  // The status travels with the text because the row the reader writes says whether the page opened and
  // with what answer: a 403 after the turn is a fact about the page, and the gate reads the row instead of
  // fetching again. Owner's ruling, 21 Dec.
  try {
    const response = await fetchImpl(url, { headers: { "User-Agent": USER_AGENT } });
    if (!response.ok) return { text: null, status: response.status };
    const html = await response.text();
    return {
      status: response.status,
      text: html
        .replace(/<script[\s\S]*?<\/script>/giu, " ")
        .replace(/<style[\s\S]*?<\/style>/giu, " ")
        .replace(/<[^>]+>/gu, " ")
        .replace(/\s+/gu, " ")
        .slice(0, 200_000),
    };
  } catch {
    return { text: null, status: null };
  }
}

export async function egyptPriceSearch(
  query: string,
  apiKey: string,
  fetchImpl: EgyptFetchLike,
  /** How many days back the subject's price may be. `null` means announced: no window is asked for. */
  windowDays: number | null = null,
): Promise<EgyptPriceHit[]> {
  if (!apiKey) return [];
  const ask = async (days: number | null): Promise<EgyptPriceHit[]> => {
    try {
      const response = await fetchImpl(TAVILY, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        // The date is asked for because the answer is asked for the date: without `include_published_date`
        // the provider leaves it out, and a row with no date cannot date a price.
        //
        // The window is asked for because the answer is asked about today. Measured on v607: «الدولار بكام
        // النهاردة» was answered from a page dated 2026-09-30, because nothing in the search asked for
        // anything recent and the provider ranked an evergreen page first. `days` needs `topic: news`, and
        // the window is the subject's - two days for a currency, a month for iron.
        body: JSON.stringify({
          query,
          search_depth: "basic",
          max_results: 4,
          country: "egypt",
          include_published_date: true,
          ...(typeof days === "number" && days > 0 ? { topic: "news", days } : {}),
        }),
      });
      if (!response.ok) return [];
      const payload = await response.json().catch(() => null) as Record<string, any> | null;
      const rows = Array.isArray(payload?.results) ? payload!.results : [];
      return rows.slice(0, 4).map((row: Record<string, unknown>) => ({
        title: String(row.title ?? "").slice(0, 160),
        url: String(row.url ?? ""),
        snippet: String(row.content ?? "").replace(/\s+/gu, " ").slice(0, 400),
        published: publishedDate(row.published_date),
      }))
        .filter((hit: EgyptPriceHit) => hit.url.length > 0)
        .filter((hit: EgyptPriceHit) => !NOT_A_PRICE_SOURCE.test(hit.url));
    } catch {
      return [];
    }
  };
  const windowed = typeof windowDays === "number" && windowDays > 0;
  const first = await ask(windowed ? windowDays : null);
  // An empty window is not "there is no price in Egypt". The second ask is what keeps the answer able to
  // say "the newest price I have is dated 30 September" instead of "I found nothing".
  if (windowed && first.length === 0) return await ask(null);
  return first;
}

const PRAYER_WORDS = /مواقيت|ميعاد\s+الصلاه|وقت\s+الصلاه|الفجر|المغرب|العشا|العشاء|الظهر|العصر|أذان|اذان/u;
const PRICE_WORDS = /سعر|أسعار|اسعار|بكام|بكام|كام\s+يوصل|تمن|أسعارها/u;
const PLACE_WORDS = /فين|مكان|عنوان|محافظه|مركز|قرية|قريه|حي|منطقه|منطقه|بعيد|قريب/u;

export type EgyptIntent = { kind: "prayer"; place: string } | { kind: "price"; query: string } | { kind: "place"; place: string } | null;

/** What the message is asking for, if it is an Egyptian fact this module can ground. */
export function detectEgyptIntent(text: string): EgyptIntent {
  const normalized = normalizeEgyptianName(text);
  if (!normalized) return null;
  if (PRAYER_WORDS.test(normalized)) {
    const place = governorateForPlace(normalized)?.place
      ?? normalized.split(" ").find((word) => word.length > 2 && !PRAYER_WORDS.test(word)) ?? "";
    return { kind: "prayer", place: place || "القاهرة" };
  }
  if (PRICE_WORDS.test(normalized)) return { kind: "price", query: String(text).slice(0, 200) };
  if (PLACE_WORDS.test(normalized)) {
    const place = governorateForPlace(normalized);
    if (place) return { kind: "place", place: place.place };
  }
  return null;
}

function formatTime(value: string): string {
  return /^\d{2}:\d{2}$/.test(value) ? value : "";
}

/**
 * The block that goes into the system prompt for this turn. It is written in
 * Egyptian so the model does not switch register to quote it, and it says where
 * each number came from so the answer can name its source.
 */
export async function buildEgyptGrounding(input: {
  text: string;
  tavilyKey?: string;
  now?: Date;
  fetchImpl: EgyptFetchLike;
}): Promise<EgyptGrounding | null> {
  const intent = detectEgyptIntent(input.text);
  if (!intent) return null;
  // Required, not defaulted. A grounding that quietly reaches the live network is a grounding whose
  // test passes on a laptop and fails on a runner, and it reads the outside world during a test.
  const fetchImpl = input.fetchImpl;
  if (typeof fetchImpl !== "function") {
    throw new Error("buildEgyptGrounding needs an injected fetchImpl: grounding must never read over the live network");
  }
  const now = input.now ?? new Date();

  if (intent.kind === "prayer") {
    const place = await geocodeEgyptPlace(intent.place, fetchImpl);
    if (!place) return null;
    const times = await egyptPrayerTimes(place, { date: now, fetchImpl });
    if (!times) return null;
    const order = ["Fajr", "Sunrise", "Dhuhr", "Asr", "Maghrib", "Isha"] as const;
    const labels: Record<string, string> = {
      Fajr: "الفجر", Sunrise: "الشروق", Dhuhr: "الظهر", Asr: "العصر", Maghrib: "المغرب", Isha: "العشا",
    };
    const lines = order
      .filter((key) => formatTime(times.timings[key]))
      .map((key) => `- ${labels[key]}: ${times.timings[key]}`);
    const block = [
      "## بيانات مصر (مواقيت صلاة من مصدر حي، استخدمها زي ما هي)",
      `المكان: ${place.name}${place.governorate ? `، محافظة ${place.governorate}` : ""}.`,
      `التاريخ: ${times.date} بتوقيت ${times.timezone}. طريقة الحساب: ${times.method}.`,
      ...lines,
      "لو المستخدم سأل عن مكان تاني، قول إن المواقيت اللي عندك للمكان ده ومتقولش أرقام من دماغك.",
    ].join("\n");
    return { block, sources: [times.source, place.source], kind: "prayer" };
  }

  if (intent.kind === "price") {
    // His words are not a search query on their own: "بكام الآيفون ١٧؟" finds a hymn video. The
    // country and the year are what make it a search for a price in Egypt this year, and the year is
    // the one fact the model cannot supply for itself.
    const query = priceSearchQuery(intent.query, now);
    // The window follows what moves the price: a currency in two days, a commodity in a week, iron in a
    // month, a decree price never. The subject is read from his words, and the row is not thrown away when
    // it is old - the sentence about its date is what carries that.
    const hits = await egyptPriceSearch(query, input.tavilyKey ?? "", fetchImpl, priceSubjectFor(intent.query).maxAgeDays);
    // No hits at all is not "I searched and found nothing": nothing was searched, so there is no
    // block to build and no sentence about a search that did not happen.
    if (!hits.length) return null;
    // A snippet is not a source. A line is offered to the model only when a number was found in it
    // or in the page behind it, and every such line carries the URL the number came from.
    const priced: Array<{ title: string; url: string; price: string; kind: PriceSourceKind; published: string | null }> = [];
    for (const hit of hits.slice(0, 4)) {
      const kind = classifyPriceSource(hit.url);
      const fromSnippet = priceIn(hit.snippet);
      if (fromSnippet) {
        priced.push({ title: hit.title, url: hit.url, price: fromSnippet, kind, published: hit.published });
        continue;
      }
      const page = await readPricePage(hit.url, fetchImpl);
      const fromPage = page.text ? priceIn(page.text) : null;
      if (fromPage) priced.push({ title: hit.title, url: hit.url, price: fromPage, kind, published: hit.published });
    }
    // The gate, and the whole point of the classification: a range is only offered when at least one
    // of the priced pages is one a person would take a price from. When every number came from an
    // aggregator, a marketplace or a social page, the answer is the honest one, because "the sources
    // disagree" between two pages that do not publish prices is the most confident-sounding sentence
    // this block can produce and the least true.
    const primary = priced.filter((hit) => isPrimaryPriceSource(hit.url));
    if (!primary.length) {
      // Nothing a person would accept carried a number. The block says exactly that, and says what
      // was searched, so the answer can be an honest "I found no live price" instead of a marketplace
      // named as a source.
      // Two sentences, both short, and neither of them a taxonomy. He does not want to hear about source
      // classes; he wants to hear that there is no number and, in a handful of words, why. The classes
      // travel in `rejected` to the log, where they are useful and where nobody has to read them.
      const reason = priced.length === 0
        ? "مفيش رقم سعر ظاهر في الصفحات اللي قدرت أفتحها، فمفيش رقم تقدر تنقله."
        : "مفيش سعر أقدر أنقله، اللي لقيته مواقع بتجمع أسعار مش مصدر.";
      const block = [
        // The block describes the state of the sources, never an act the model performed. It used to
        // say «بحثت عن: «...»» and «قول إنك بحثت» - our words, handed to a model, which then told the
        // person it had searched. Measured 18 Dec: a reply said «البحث اللي عملته رجع من غير أي نتيجة»
        // on a turn where no tool ran at all. The sentence was ours before it was the model's.
        "## بيانات مصر (أسعار من مصادر، من غير مصدر أساسي)",
        `السؤال: «${query}». المصادر اللي عندي عنه مش حديثة.`,
        reason,
        "لو سأل عن السعر: قول إن اللي عندك مش سعر حي من مصدر أساسي ظاهر، وإن المصادر مش حديثة. ومتقولش إنك بحثت. ومتسمّيش موقع أو جريدة على إنه مصدر لرقم، ومتقولش رقم من دماغك.",
      ].join("\n");
      return {
        block,
        sources: hits.map((hit) => hit.url),
        kind: "price",
        // Nothing was offered, so there is nothing to cite: no line, rather than a line naming a page the
        // answer did not use.
        rows: [],
        figures: [],
        rejected: priced.map((hit) => ({ url: hit.url, kind: hit.kind })),
      };
    }
    // Only the primary lines are offered. A number from an aggregator or a marketplace is not offered
    // with a label, because a label is not a refusal: measured on v446, a single alibaba number came back
    // as «بـ 106,666 جنيه حسب electronics.alibaba.com (مش مصدر أساسي: ...)» - the label was there and the
    // number was still the answer. A caveat on a number is the third mode, and it is the worst of the
    // three. What a person would not accept is not shown to her at all; it goes to `rejected` for the log.
    const ordered = primary;
    const primaryNumbers = [...new Set(primary.map((hit) => hit.price))];
    const rangeRule = primaryNumbers.length >= 2
      // Two pages a person would accept, disagreeing: that difference is information, and it is the
      // only case where the range sentence is allowed to exist.
      ? "لو الأرقام مختلفة بين المصادر الأساسية، قول إن الأرقام مختلفة واذكر المدى مع اسم الموقع مرة واحدة. ومتعملش مدى من رقم مصدره مش أساسي."
      : "اذكر الرقم اللي من مصدر أساسي. ولو في أرقام تانية على مواقع مش أساسية، متعملهاش مدى ومتقارنهاش بيها ومتسمّيهاش مصدر للسعر.";
    const block = [
      "## بيانات مصر (أسعار من بحث حي)",
      ...ordered.map((hit, index) =>
        // A row with no url never renders a trailing dash: the sources line is built from rows that
        // have one, and a frame with nothing in it is the «()» defect in a different costume. The date
        // rides on the same line, when the search said there is one.
        `${index + 1}. ${hit.price} جنيه — ${hit.title}${hit.url ? ` — ${hit.url}` : ""}${hit.published ? ` — ${hit.published}` : ""}${
          isPrimaryPriceSource(hit.url) ? "" : " — (مش مصدر أساسي: رقم موجود على الصفحة ومش سعر السوق)"
        }`),
      // The date rule, and it is his own: a fact may only be stated if a source returned it, and a date is
      // a fact like a price. A line with no date on it does not license one, and the clock is not a source:
      // computing today's date into the sentence produces something that looks sourced and is not.
      "أي تاريخ تكتبه لازم يكون مكتوب في نفس السطر اللي جنبه. لو السطر مفيهوش تاريخ، متقولش تاريخ خالص - لا النهاردة ولا يوم الأسبوع ولا سنة. ولو هو سأل عن النهاردة والسطر مفيهوش تاريخ، قول إن السعر ده من غير تاريخ ظاهر.",

      rangeRule,
      "اكتب الرقم بالمصري: «270 جنيه»، مش «270 جنيهًا». وما تكتبش «بدل 280» من غير ما تقول بدل إيه، وما تخلطش مصدرين في رقم واحد.",
    ].join("\n");
    return {
      block,
      sources: ordered.map((hit) => hit.url),
      // The offered lines, as rows: the same url, the same title, and the date the line carries or "".
      rows: ordered
        .filter((hit) => hit.url.trim().length > 0)
        .map((hit) => ({ url: hit.url.trim(), title: hit.title.trim(), published: hit.published ?? "" })),
      kind: "price",
      // Only the primary numbers: a figure the answer states that is not here has no page behind it a
      // person would accept, and the sentence that carries it is dropped rather than shipped.
      // Trimmed at the source, like `figuresFromSearchResults` does: a url of spaces is not an address,
      // and a consumer that trusts it prints «()». The figure still travels, with an empty url, so the
      // number is known and kept - it just gets no link.
      figures: primary.map((hit) => ({ value: hit.price, url: hit.url.trim() })),
      rejected: priced.filter((hit) => !isPrimaryPriceSource(hit.url)).map((hit) => ({ url: hit.url, kind: hit.kind })),
    };
  }

  const place = await geocodeEgyptPlace(intent.place, fetchImpl);
  if (!place) return null;
  const block = [
    "## بيانات مصر (مكان من مصدر حي)",
    `المكان: ${place.name}${place.governorate ? `، محافظة ${place.governorate}` : ""}.`,
    place.latitude !== null && place.longitude !== null
      ? `الإحداثيات: ${place.latitude.toFixed(4)}, ${place.longitude.toFixed(4)}.`
      : "مفيش إحداثيات دقيقة متاحة للمكان ده.",
  ].join("\n");
  return { block, sources: [place.source], kind: "place" };
}

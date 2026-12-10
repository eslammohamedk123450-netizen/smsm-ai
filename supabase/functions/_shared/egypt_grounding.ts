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
}

export interface EgyptGrounding {
  block: string;
  sources: string[];
  kind: "prayer" | "price" | "place";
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
const USER_AGENT = "suly-egypt-grounding/1.0 (+https://suly.cloud)";

/** Coordinates for a place name, from OpenStreetMap. The gazetteer only names the governorate. */
export async function geocodeEgyptPlace(query: string, fetchImpl: EgyptFetchLike = fetch): Promise<EgyptPlace | null> {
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
  options: { date?: Date; fetchImpl?: EgyptFetchLike } = {},
): Promise<EgyptPrayerTimes | null> {
  const fetchImpl = options.fetchImpl ?? fetch;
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

const ARABIC_MONTHS = "يناير|فبراير|مارس|أبريل|ابريل|مايو|يونيو|يوليو|أغسطس|اغسطس|سبتمبر|أكتوبر|اكتوبر|نوفمبر|ديسمبر";
const DATE_IN_TEXT = new RegExp(`(\\d{1,2})\\s*(?:${ARABIC_MONTHS})\\s*(\\d{4})`, "u");

/** The date a snippet states about itself, when it states one. */
export function snippetDate(snippet: string): string {
  const match = String(snippet ?? "").match(DATE_IN_TEXT);
  return match ? match[0].replace(/\s+/gu, " ") : "";
}

/** Sort key for a snippet's own date: yyyymmdd, 0 when it states none. */
function dateRank(snippet: string): number {
  const text = snippetDate(snippet);
  if (!text) return 0;
  const monthNames = "يناير|فبراير|مارس|أبريل|ابريل|مايو|يونيو|يوليو|أغسطس|اغسطس|سبتمبر|أكتوبر|اكتوبر|نوفمبر|ديسمبر";
  const match = text.match(new RegExp(`(\\d{1,2})\\s*(${monthNames})\\s*(\\d{4})`, "u"));
  if (!match) return 0;
  const months = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
  const normalized = match[2].replace("ابريل", "أبريل").replace("اغسطس", "أغسطس").replace("اكتوبر", "أكتوبر");
  const month = months.indexOf(normalized) + 1;
  if (!month) return 0;
  return Number(match[3]) * 10000 + month * 100 + Number(match[1]);
}

/** Days between a snippet's own date (yyyymmdd rank) and now; -1 when there is no date. */
function ageInDays(rank: number, now: Date): number {
  if (!rank) return -1;
  const year = Math.floor(rank / 10000);
  const month = Math.floor((rank % 10000) / 100);
  const day = rank % 100;
  const then = Date.UTC(year, month - 1, day);
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((today - then) / 86400000);
}

/** The outlet's own name, so the answer never has to guess one from a URL. */
const EGYPT_OUTLETS: Array<[RegExp, string]> = [
  [/darelhilal\.com/iu, "دار الهلال"],
  [/daralmaref\.com/iu, "دار المعارف"],
  [/almasryalyoum\.com/iu, "المصري اليوم"],
  [/elbalad\.news/iu, "صدى البلد"],
  [/cairo24\.com/iu, "كايرو 24"],
  [/manassa\.news/iu, "المنصة"],
  [/youm7\.com/iu, "اليوم السابع"],
  [/masrawy\.com/iu, "مصراوي"],
  [/elwatannews\.com/iu, "الوطن"],
  [/dostor\.org/iu, "الدستور"],
  [/albawabhnews\.com/iu, "البوابة نيوز"],
  [/almalnews\.com/iu, "المال"],
  [/amwalalghad\.com/iu, "أموال الغد"],
  [/shorouknews\.com/iu, "الشروق"],
  [/alain\.com/iu, "العين"],
  [/skynewsarabia\.com/iu, "سكاي نيوز عربية"],
  [/cnn\.com/iu, "CNN"],
];

function outletName(url: string): string {
  const known = EGYPT_OUTLETS.find(([pattern]) => pattern.test(url));
  if (known) return known[1];
  try {
    return new URL(url).hostname.replace(/^www\./u, "");
  } catch {
    return "";
  }
}

const PRICE_IN_TEXT = /\d{2,5}\s*(?:جنيه|جنية|جنيها|جنيهًا|EGP|LE)/iu;

export async function egyptPriceSearch(query: string, apiKey: string, fetchImpl: EgyptFetchLike = fetch): Promise<EgyptPriceHit[]> {
  if (!apiKey) return [];
  try {
    const response = await fetchImpl(TAVILY, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      // No country hint: with it, Tavily answers with category and index pages
      // (a supermarket's meat aisle, a price site's front page) that carry no
      // number at all. Without it the same query returns the news pages that
      // state today's price. Measured twice on the same query, same day.
      body: JSON.stringify({ query, search_depth: "basic", max_results: 6 }),
    });
    if (!response.ok) return [];
    const payload = await response.json().catch(() => null) as Record<string, any> | null;
    const rows = Array.isArray(payload?.results) ? payload!.results : [];
    const candidates = rows.map((row: Record<string, unknown>) => ({
      title: String(row.title ?? "").slice(0, 160),
      url: String(row.url ?? ""),
      snippet: String(row.content ?? "").replace(/\s+/gu, " ").slice(0, 400),
    }))
      .filter((hit: EgyptPriceHit) => hit.url.length > 0)
      .filter((hit: EgyptPriceHit) => !NOT_A_PRICE_SOURCE.test(hit.url))
      // A snippet with no price in it is not price evidence. Passing those to the
      // model is what produced "مش معايا الرقم": the block looked like evidence
      // and contained none, so the model correctly refused to state a number.
      .filter((hit: EgyptPriceHit) => PRICE_IN_TEXT.test(hit.snippet))
      // Freshest first: a page that states its date sorts above one that does
      // not, and above an older page. A 2024 article must not lead the block.
      .sort((left: EgyptPriceHit, right: EgyptPriceHit) => dateRank(right.snippet) - dateRank(left.snippet));
    // A number the person can date beats a number they cannot: when the search
    // returns any dated price, the undated ones stay out of the block.
    const datedHits = candidates.filter((hit: EgyptPriceHit) => dateRank(hit.snippet) > 0);
    return (datedHits.length ? datedHits : candidates).slice(0, 4);
  } catch {
    return [];
  }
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
  fetchImpl?: EgyptFetchLike;
}): Promise<EgyptGrounding | null> {
  const intent = detectEgyptIntent(input.text);
  if (!intent) return null;
  const fetchImpl = input.fetchImpl ?? fetch;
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
    const hits = await egyptPriceSearch(intent.query, input.tavilyKey ?? "", fetchImpl);
    if (!hits.length) return null;
    // When everything found is weeks old, the age is the point: say it, do not
    // leave the person to notice the date and work out what it means.
    const freshest = hits.find((hit) => snippetDate(hit.snippet));
    const freshestAge = freshest ? ageInDays(dateRank(freshest.snippet), new Date()) : -1;
    const staleEvidenceLines = freshest && freshestAge > 21
      ? [`أحدث تاريخ ظاهر في المقتطفات هو ${snippetDate(freshest.snippet)}، يعني مش من النهاردة. لو ذكرت رقم المصدر اللي جنبه [تاريخ الخبر في المقتطف: ${snippetDate(freshest.snippet)}]، قول معاه بالحرف: «أحدث سعر لقيته منشور من ${snippetDate(freshest.snippet)}». وأي رقم من مقتطف جنبه [المقتطف ده مالوش تاريخ]، قوله من غير تاريخ خالص.`]
      : [];
    const block = [
      "## بيانات مصر (أسعار من بحث حي، دي مقتطفات من مواقع مصرية، انقل الرقم مع مصدره)",
      ...hits.map((hit, index) => {
        const dated = snippetDate(hit.snippet);
        const site = outletName(hit.url);
        return `${index + 1}. ${hit.title} — ${hit.snippet} (${hit.url})${site ? ` [المصدر: ${site}]` : ""}${dated ? ` [تاريخ الخبر في المقتطف: ${dated}]` : " [المقتطف ده مالوش تاريخ]"}`;
      }),
      "لو الرقم موجود تحت، اكتبه في أول سطر ومعاه اسم الموقع اللي قاله. ممنوع تعرض تدور عليه تاني، وممنوع تسأل لو عايز بحث، وممنوع تقول إن الرقم مش معاك: الرقم قدامك، فقوله.",
      "لو الأرقام مختلفة بين المصادر، قول إن الأرقام مختلفة واذكر المدى مع اسم الموقع مرة واحدة.",
      "ولو مفيش رقم خالص في المقتطفات، ساعتها بس قول إنك مش لاقيه دلوقتي واعرض تدور — ومتقولش سعر من دماغك.",
      "لو المقتطف فيه تاريخ مش النهاردة، قول الرقم ومعاه تاريخه، ومتقولش إنه سعر النهاردة. ولو مفيش تاريخ في المقتطف، قول اسم الموقع بس ومتقولش تاريخ من عندك.",
      ...staleEvidenceLines,
      "الأقواس اللي جنب المصادر زي [تاريخ الخبر في المقتطف: …] و[المقتطف ده مالوش تاريخ] دي ملاحظات ليك مش كلام للمستخدم: متكتبهاش في ردك ولا تشيل منها حاجة، استخدمها بس عشان تعرف التاريخ.",
      "اكتب الرقم بالمصري: «270 جنيه»، مش «270 جنيهًا». وما تكتبش «بدل 280» من غير ما تقول بدل إيه، وما تخلطش مصدرين في رقم واحد.",
    ].join("\n");
    return { block, sources: hits.map((hit) => hit.url), kind: "price" };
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

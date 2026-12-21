import { questionTopic } from "./question_topic.ts";
// supabase/functions/_shared/source_policy.ts
//
// Which rows an answer about Egypt may stand on, decided on the rows and not on the query.
//
// Measured on v594, «سعر iPhone 17 Pro 256 جيجا في مصر»: the query was right and the five rows were
// wrong - a classifieds listing (eg.opensooq.com), an article about an iOS update (mobi3araby.com),
// an Instagram page, and two Vietnamese pages (chotot.com). The reviewer read a listing's asking price
// as the phone's price, and read "17" out of an iOS version number as a figure. A better query does not
// fix that: the rows were never sources, and the fix is to say so before the model reads them.
//
// So this is a policy over rows, in three parts:
//   - a host that cannot be a price source at all: classifieds, social, and - for an Egyptian question
//     about a price or a local fact - any host that is not Egyptian;
//   - a preferred host that moves forward but never excludes the rest (the Central Bank for the dollar,
//     the Official Gazette for a decree, Masrawy for gold): preferred means first, not only;
//   - what the row's date is worth. A date the search index reports is not the page's date, and a page
//     with no date cannot be presented as today's - "official is not current" is the same rule one
//     level up: an official page carrying an old date is not an answer to a question about today.
//
// It reads rows and returns a verdict per row with the reason in words, because the reason is what the
// benchmark lane prints when it measures this on the live provider.

import { classifyPriceSource } from "./egypt_grounding.ts";
export type PolicyRow = {
  url: string;
  title?: string | null;
  /** The date the search provider reported for the row. Not the page's own date. */
  published?: string | null;
  /** The date read off the page itself, when something opened it. */
  pageDate?: string | null;
  /** The row's text, when the caller has it. Used only for the price-shape check. */
  text?: string | null;
};

export type Subject = "price" | "local" | "news";

export type PolicyVerdict = {
  row: PolicyRow;
  keep: boolean;
  /** Lower is better. Preferred first, then dated Egyptian, then undated, then foreign. */
  rank: number;
  /** The reason in words: this is what gets printed when the policy is measured. */
  why: string;
  /** Where the date came from, and therefore what the answer may say about it. */
  dateSource: "page" | "index" | "none";
};

/** Classifieds and marketplaces: the number is a seller's asking price, not a market price. */
/**
 * The refusal half of this file derives from the grounding's classification, because a marketplace does not
 * stop being one when its domain ends in .eg. Found by the domain diff on 20 Dec: `jumia.com.eg` and
 * `noon.com.eg` were refused by the grounding and kept here, and YouTube was kept in news mode because the
 * only rule refusing it was "not Egyptian". The lists below stay as the names this file knows on its own;
 * they no longer decide alone.
 */
const NON_SOURCE_KINDS = new Set(["social", "marketplace", "aggregator"]);

const WHY_NOT_A_SOURCE: Record<string, string> = {
  social: "صفحة سوشيال: مش مصدر لرقم",
  marketplace: "إعلان مبيعات: الرقم سعر بائع مش سعر سوق",
  aggregator: "مجمّع أسعار: بيجمع أسعار غيره ومش بينشر سعر",
};

const CLASSIFIEDS = new Set([
  "opensooq.com", "eg.opensooq.com", "dubizzle.com", "dubizzle.com.eg", "olx.com.eg", "olx.com",
  "hatla2ee.com", "contactcars.com", "aqarmap.com", "propertyfinder.eg", "bayut.com", "mls.com.eg",
]);

/** Social: a page or a post is not a source for a figure. */
const SOCIAL = new Set([
  "instagram.com", "facebook.com", "m.facebook.com", "tiktok.com", "x.com", "twitter.com",
  "threads.net", "snapchat.com", "pinterest.com",
  // Added 21 Dec: a t.co row is an X post behind a shortener, and it was being refused as a foreign
  // domain, which named the wrong reason for a row that is a social page.
  "t.co",
]);

/** Hosts known to be Egyptian without a .eg suffix. Verified ones only, from the source map. */
const EGYPTIAN_HOSTS = new Set([
  "masrawy.com", "youm7.com", "almasryalyoum.com", "egajtd.com", "ts3era.com", "capmas.gov.eg",
  "cbe.org.eg", "alamiria.com", "sis.gov.eg", "ai.gov.eg", "mobi3araby.com", "mob4me.com",
  "dream2000.com", "ict-misr.com", "radarmisr.com", "bekam.ai", "waffari.com",
  // From the source map, and not .eg: the map names fawsil for phones, and the TLD rule dropped it.
  // Measured 19 Dec on real Tavily rows: fawsil.com was dropped as foreign on the very question the
  // map names it for. An Egyptian source is not a domain suffix.
  "fawsil.com",
  // Egyptian outlets that carry no .eg suffix. They were refused as foreign until the domain diff of 20 Dec,
  // which is the one thing that rule could not see: it decided foreignness by absence from this list.
  "shorouknews.com", "elbalad.news", "alborsanews.com", "amwalalghad.com", "masr360.com",
  "mobtada.com", "dostor.org", "alwafd.news", "aitnews.com", "enterprise.press",
  // Added 21 Dec on the owner's word, each with the evidence that it is Egyptian: the same defect as
  // the 20 Dec diff, found by replaying ten real price queries and reading the policy's own verdicts.
  // Vetogate's own strapline is «بوابة فيتو - أخبار مصر والعالم»; El Watan is «الوطن», an Egyptian
  // daily; Egypt Telegraph's about page names Cairo; Arab Finance is an Egyptian financial wire that
  // covers the Egyptian Financial Regulatory Authority; Nile FM is a Cairo radio station.
  "vetogate.com", "elwatannews.com", "egypttelegraph.com", "arabfinance.com", "nilefm.com",
]);

/**
 * Preferred, from the source map and nothing else: the Central Bank for the dollar, the Official
 * Gazette for a decree, Masrawy's dated pages for gold and fuel. A preferred host moves a row forward;
 * it never removes the others, because on the day the preferred page is down the next one has to answer.
 */
const PREFERRED: Array<{ host: string; subject: Subject; why: string }> = [
  { host: "cbe.org.eg", subject: "price", why: "البنك المركزي: سعر الدولار بتاريخه" },
  { host: "alamiria.com", subject: "price", why: "الوقائع المصرية: نص القرار" },
  { host: "masrawy.com", subject: "price", why: "صفحة مؤرخة بالساعة للذهب والوقود" },
  { host: "ai.gov.eg", subject: "news", why: "المجلس الوطني للذكاء الاصطناعي: خبر رسمي" },
];

/** A number with a currency beside it: the shape of a price, which a price question needs in a row. */
const CURRENCY_FIGURE = /\d[\d.,٬]*\s*(?:جنيه|جنية|جنيهًا|ج\.م|EGP|LE|دولار|USD|يورو|EUR)/iu;

export function hostOf(url: string): string {
  try {
    return new URL(String(url ?? "")).host.replace(/^www\./u, "").toLowerCase();
  } catch {
    return "";
  }
}

/** A host that belongs to Egypt: the .eg suffix, or one of the verified names above. */
export function isEgyptianHost(host: string): boolean {
  const name = String(host ?? "").toLowerCase().replace(/^www\./u, "");
  if (!name) return false;
  if (name === "eg" || name.endsWith(".eg")) return true;
  if (EGYPTIAN_HOSTS.has(name)) return true;
  for (const known of EGYPTIAN_HOSTS) if (name.endsWith(`.${known}`)) return true;
  return false;
}

function preferredFor(host: string, subject: Subject): string | null {
  for (const entry of PREFERRED) {
    if (entry.subject !== subject) continue;
    if (host === entry.host || host.endsWith(`.${entry.host}`)) return entry.why;
  }
  return null;
}

/**
 * What makes a page evidence of a market other than Egypt's, or nothing.
 *
 * Read off the row and never off the absence of a name from a list: the owner's ruling of 21 Dec is
 * that a short list cannot decide foreignness, because it decides it by omission and every omission
 * costs an Egyptian question its answer. Four signals, each one a fact in the row itself.
 */
const FOREIGN_CITY = /(دبي|أبوظبي|ابوظبي|الرياض|جدة|الدوحة|الكويت|المنامة|عمّان|بغداد|بيروت|الخرطوم|تونس|الجزائر|الرباط|الدار البيضاء|طرابلس|إسطنبول|اسطنبول|Dubai|Abu Dhabi|Riyadh|Jeddah|Doha|Kuwait City|Amman|Beirut|Baghdad|Istanbul)/iu;
const FOREIGN_CURRENCY = /(درهم|ريال|دينار|ليرة|روبية|روبل|كرونة|راند|AED|SAR|KWD|QAR|BHD|OMR|JOD|IQD)/iu;
const HAS_ARABIC = /[\u0600-\u06FF]/u;

export function foreignMarketEvidence(host: string, row: PolicyRow): string | null {
  const tld = String(host ?? "").toLowerCase().split(".").pop() ?? "";
  if (tld.length === 2 && tld !== "eg") return `نطاق بلد تانية: .${tld}`;
  const said = `${row.title ?? ""} ${row.text ?? ""}`.trim();
  if (said.length > 0 && !HAS_ARABIC.test(said)) return "النص مش عربي";
  const city = said.match(FOREIGN_CITY);
  if (city) return `بيتكلم عن ${city[0]}`;
  const money = said.match(FOREIGN_CURRENCY);
  if (money) return `الرقم بعملة تانية: ${money[0]}`;
  return null;
}

/**
 * The rows an answer may stand on, in the order they should be read.
 *
 * `subject` decides how hard the Egyptian rule is, in three tiers (owner's rulings, 20 Dec):
 *
 *   price  - strict. The number asked about here comes from here: a listing in another country's market
 *            is not a weaker source, it is a different market, and its number is a wrong number.
 *   local  - an Egyptian page reads first and a foreign page is kept, but the sources line marks the
 *            foreign row «مصدر مش مصري». A procedure from another country is a wrong procedure, not a
 *            weaker source, so the person has to know which country it came from.
 *   news   - an Egyptian page reads first, and a foreign page is kept with no condition.
 *
 * The row that is refused is the unreliable one, never the foreign one on its own.
 */
/**
 * Which subject a question is about, built on the one topic judgement.
 *
 * Measured 21 Dec: this file carried its own copy of the price word list, with `\b` beside Arabic
 * letters - boundaries that never fire there, so «كام» as a whole word was missed while the copy in
 * `question_topic.ts` caught it. Two copies of one judgement gave the same question two answers. There
 * is one list now, in `question_topic.ts`, and a question about a time or a place is not a price
 * question whatever word it asks with - «الاجتماع بكرة الساعة كام؟» is a time, not a number to spend.
 */
export function subjectOf(message: string): Subject {
  const said = String(message ?? "");
  const topic = questionTopic(said);
  if (topic === "time_or_place") return "local";
  if (topic === "price") return "price";
  if (/(أخبار|اخبار|news|آخر الأخبار)/iu.test(said)) return "news";
  return "local";
}

/** A word that names Egypt: the only evidence a host this file cannot place can offer. */
const EGYPT_MARKER = /(مصر|مصري|مصرية|المصرى|المصري|القاهرة|ج\.م)/u;

/**
 * Egypt in the domain's own name. Not a list: a reading of the name, so it grows by itself - aboutmsr,
 * tahiamasr, egy.gold, osoulmisrmagazine, gold.ngmisr all pass and none of them is written anywhere.
 * Owner's ruling, 21 Dec: the snippet is not the page, and two plainly Egyptian pages were withheld
 * because their snippet carried no pound figure.
 */
const EGYPT_IN_HOST = /(?:^|\.)[a-z0-9-]*(?:masr|misr|egy)[a-z0-9-]*(?:\.|$)/u;

/** Whether the row's snippet carries no currency figure at all. */
const figureless = (row: PolicyRow): boolean =>
  typeof row.text === "string" && row.text.trim().length > 0 && !CURRENCY_FIGURE.test(row.text);

export function applySourcePolicy(
  rows: readonly PolicyRow[],
  options: { subject: Subject },
): { kept: PolicyVerdict[]; dropped: PolicyVerdict[] } {
  const kept: PolicyVerdict[] = [];
  const dropped: PolicyVerdict[] = [];
  // Owner's ruling, 20 Dec, after five turns came back `kept=0 dropped=5` on questions about Egypt:
  // an Egyptian source is a priority, not a condition, and the row to refuse is the unreliable one,
  // not the foreign one. A question about Tanta can be answered from a trustworthy foreign page. What
  // stays strict is a price: a listing in another country's market is not a weaker source for the
  // price here, it is a different market, and the number it carries is a wrong number.
  const strict = options.subject === "price";
  for (const row of rows) {
    const host = hostOf(row.url);
    const pageDate = String(row.pageDate ?? "").trim();
    const indexDate = String(row.published ?? "").trim();
    const dateSource: PolicyVerdict["dateSource"] = pageDate ? "page" : indexDate ? "index" : "none";
    const verdict = (keep: boolean, rank: number, why: string): void => {
      const entry: PolicyVerdict = { row, keep, rank, why, dateSource };
      (keep ? kept : dropped).push(entry);
    };
    if (!host) {
      verdict(false, 99, "رابط مش مقروء: مش عارف النطاق");
      continue;
    }
    const kind = classifyPriceSource(row.url);
    if (NON_SOURCE_KINDS.has(kind)) {
      verdict(false, 99, WHY_NOT_A_SOURCE[kind] ?? "الصفحة دي مش مصدر لرقم");
      continue;
    }
    if (CLASSIFIEDS.has(host) || [...CLASSIFIEDS].some((known) => host.endsWith(`.${known}`))) {
      verdict(false, 99, "إعلان مبيعات: الرقم سعر بائع مش سعر سوق");
      continue;
    }
    if (SOCIAL.has(host) || [...SOCIAL].some((known) => host.endsWith(`.${known}`))) {
      verdict(false, 99, "صفحة سوشيال: مش مصدر لرقم");
      continue;
    }
    const egyptian = isEgyptianHost(host);
    if (strict && !egyptian) {
      // Owner's ruling, 21 Dec: "not on the list" is not evidence that a page is foreign. The list of
      // thirty-one names will always be short, and every name missing from it turned an Egyptian price
      // question into no answer at all - measured on ten real queries, twenty-four of thirty-five
      // dropped rows were refused as foreign, and at least five of them were Egyptian outlets.
      //
      // So the refusal now needs evidence of another market: another country's TLD, a page that is not
      // in Arabic, a foreign city, or a figure in another currency. Without that evidence the row is
      // still withheld on a price question - a wrong number costs more than no number, the owner's
      // rule - but it is withheld as uncertain, not called foreign.
      const foreign = foreignMarketEvidence(host, row);
      if (foreign) {
        verdict(false, 99, `دليل إن الصفحة من سوق تاني: ${foreign}`);
        continue;
      }
      // Owner's ruling, 21 Dec, on the measurement that followed: of twelve hosts withheld as "not
      // sure", eleven carried Arabic text, an Egyptian pound figure and Egypt-specific content -
      // «القاهرة - مباشر: أسعار الحديد والأسمنت في الأسواق المصرية», «أسعار الوقود الرسمية في مصر».
      // Withholding them emptied thirteen of thirteen replayed price queries. So a host this file
      // cannot place is kept, below every confirmed Egyptian row and with its own sentence, and no
      // warning is added to the answer: the source line already carries the site's name.
      // What keeps it is evidence in the row that the page is about this market: an Egyptian pound
      // figure and a word that names Egypt. Without both, the row is still withheld - a page nobody
      // can place, with no Egyptian evidence in it, is not a source for a price here.
      const says = `${row.title ?? ""} ${row.text ?? ""}`;
      // Three shapes of evidence, any one is enough: a pound figure beside a word that names Egypt,
      // the country's own suffix, or the country in the domain's name.
      const unplaced = (CURRENCY_FIGURE.test(says) && EGYPT_MARKER.test(says)) ||
        host.endsWith(".eg") ||
        EGYPT_IN_HOST.test(host);
      if (unplaced) {
        const unplacedWhy = dateSource === "page"
          ? "مصدر مش متأكد من بلده، بتاريخ من الصفحة: بيتقرا بعد المصري"
          : dateSource === "index"
          ? "مصدر مش متأكد من بلده، بتاريخ من الفهرس: بيتقرا بعد المصري"
          : "مصدر مش متأكد من بلده، من غير تاريخ";
        const unplacedRank = dateSource === "page" ? 4 : dateSource === "index" ? 5 : 7;
        if (figureless(row)) {
          verdict(true, 9, "مصدر مش متأكد من بلده، والمقتطف مفيهوش رقم بعملة: بيتأخر، ومش بيتشال");
          continue;
        }
        verdict(true, unplacedRank, unplacedWhy);
        continue;
      }
      verdict(false, 99, "مش متأكد إنه مصري، ومفيش في المقتطف دليل مصري: بيتشال");
      continue;
    }
    // A row whose snippet carries no currency figure is not proof of anything: the snippet is not the
    // page. Measured 19 Dec on real rows, masrawy.com - Egyptian, and a preferred host for gold and
    // fuel - was dropped on an iPhone price question because its snippet had no figure in it. It ranks
    // behind a row that does carry one, and it is not removed: the page may well have the number.
    const figurelessPriceRow = options.subject === "price" &&
      typeof row.text === "string" && row.text.trim().length > 0 && !CURRENCY_FIGURE.test(row.text);
    if (figurelessPriceRow) {
      verdict(true, 9, egyptian ? "مصري، بس المقتطف مفيهوش رقم بعملة: بيتأخر، ومش بيتشال" : "أجنبي، والمقتطف مفيهوش رقم بعسلة: بيتأخر");
      continue;
    }
    const preferred = preferredFor(host, options.subject);
    if (preferred) {
      verdict(true, dateSource === "none" ? 1 : 0, `مصدر مفضّل — ${preferred}`);
      continue;
    }
    if (dateSource === "page") {
      verdict(true, egyptian ? 2 : 4, egyptian ? "صفحة مصرية بتاريخ من الصفحة" : "صفحة أجنبية بتاريخها");
      continue;
    }
    if (dateSource === "index") {
      verdict(true, egyptian ? 3 : 5, "تاريخ من فهرس البحث، مش من الصفحة: يتقال كده في الرد");
      continue;
    }
    verdict(true, egyptian ? 6 : 7, "من غير تاريخ: يتقال إن تاريخه مش معروف");
  }
  kept.sort((a, b) => a.rank - b.rank);
  return { kept, dropped };
}

/**
 * The clause an answer carries beside a number that can change: when it is from, in the same sentence.
 *
 * Owner's decision, 19 Dec, after the first version of this said «مش أقدر أقولك ده سعر النهاردة»: a
 * number with its date is honest AND useful, and a refusal with no number leaves the person with
 * nothing. Nobody asks what a phone costs in order to be told it is unknown.
 *
 *   number + date    -> «86,420 جنيه، بتاريخ 3 ديسمبر»
 *   number, no date  -> «86,420 جنيه، بس المصدر مش مكتوب عليه تاريخ»
 *   no number at all -> the sources are named and said to carry no clear number
 *
 * None of the three says "I do not know" without an alternative beside it.
 */
export function figureDateClause(date: string | null): string {
  const clean = String(date ?? "").trim();
  return clean ? `، بتاريخ ${clean}` : "، بس المصدر مش مكتوب عليه تاريخ";
}

/** The line for the third case: sources were found, and not one of them carries a clear number. */
export const SOURCES_WITHOUT_FIGURE_LINE =
  "لقيت المصادر دي بس مفيش رقم صريح فيها، والمصادر مذكورة تحت.";

/**
 * The sentence that goes under a composed answer carrying a number: when that number is from.
 *
 * Attached, never instead: the number stays and the date rides with it. Measured 19 Dec on real rows -
 * the provider returned no date for any row, so the honest sentence is that the source carries none,
 * not that the answer is unknown.
 */
export function figureDateSentence(date: string | null): string {
  const clean = String(date ?? "").trim();
  return clean ? `الرقم ده من مصدر بتاريخ ${clean}.` : "الرقم ده من مصدر مش مكتوب عليه تاريخ.";
}

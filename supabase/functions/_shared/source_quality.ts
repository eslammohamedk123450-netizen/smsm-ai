// supabase/functions/_shared/source_quality.ts
//
// What kind of page a search row came from, and in what order a person would accept the rows.
//
// The measurement this file answers, taken on site-chat v48 on 16 Dec: of eight citations a person would
// not accept, five were a page that did not contain the claim (an events notice read as news, an Instagram
// post about a panel read as a record) and three were real pages that were too old or undated. Not one of
// the eight was "no source at all" - every one carried a link.
//
// This file decides nothing about his words. A host is a fact about a host: aboutmsr.com is a price
// aggregator in every dialect, and an events page is an events page whatever the sentence that led to it
// was phrased in. That is the whole basis of what is here, and it is why there is no word list, no test of
// whether a page "is about" the question, and no attempt to read his sentence for a time reference. Which
// lane a search should use, and whether it wants a day window, are the model's own tool arguments; a
// question that turns on today is a fact the model states when it calls the tool, not a word this file
// guesses at.
//
// What is left is three facts and one order: what kind of host a row is, when the row says it was
// published, whether the newest row is today's, and the order a person accepts the kinds in.

import { isTooOld, asksForPrice, priceSubjectFor } from "./price_subject.ts";
/** The kinds of page a search row can be, for the question "would a person accept this?". */
export type SourceKind = "news" | "official" | "reference" | "social" | "notice" | "unknown";

export type SourceRow = { title?: unknown; url?: unknown; content?: unknown; published_date?: unknown };

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** The host, without www, lower case. */
export function hostOf(url: string): string {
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
  "facebook.com", "fb.com", "instagram.com", "x.com", "twitter.com", "tiktok.com", "threads.net",
  "youtube.com", "youtu.be", "t.me", "telegram.me", "reddit.com", "pinterest.com", "linkedin.com",
];
const NEWS_HOSTS: readonly string[] = [
  "youm7.com", "masrawy.com", "elbalad.news", "ahram.org.eg", "almasryalyoum.com", "shorouknews.com",
  "alwafd.news", "dostor.org", "mobtada.com", "masr360.com", "alborsanews.com", "amwalalghad.com",
  "enterprise.press", "aitnews.com", "reuters.com", "apnews.com", "bbc.com", "bbc.co.uk",
  "aljazeera.net", "cnn.com", "skynewsarabia.com", "theverge.com", "techcrunch.com", "bloomberg.com",
  "ft.com", "wsj.com", "nytimes.com", "wired.com", "engadget.com",
];
const OFFICIAL_HOSTS: readonly string[] = [
  "cbe.org.eg", "capmas.gov.eg", "gov.eg", "presidency.eg", "who.int", "worldbank.org", "imf.org",
  "un.org", "europa.eu", "oecd.org", "apple.com", "samsung.com", "microsoft.com", "google.com",
];
const REFERENCE_HOSTS: readonly string[] = [
  "wikipedia.org", "britannica.com", "worldleaders.", "allworldleaders.com", "statista.com",
  "worldometers.info", "numbeo.com", "tripadvisor.", "yelp.", "openstreetmap.org",
];
/**
 * A page that announces a happening instead of reporting one.
 *
 * This is the one place a title is read, and it is not a test of his words: it is a test of the page's
 * own words, which are on the page whether or not his sentence was in Arabic, English or anything else.
 * Failure 1 of the eight was answered from an events notice, and an announcement of a conference is not
 * the news.
 */
const NOTICE_WORDS = /(?:ندوة|فعالية|فعاليات|احتفالية|مؤتمر|ورشة|ويبينار|معرض|ملتقى|إعلان|دعوة\s+لحضور|event|webinar|conference|workshop|summit|announcement|register\s+now)/iu;

/** What kind of page this row is. A fact about the host, and about the page's own headline. */
export function classifySource(row: SourceRow): SourceKind {
  const host = hostOf(text(row.url));
  if (!host) return "unknown";
  if (hostIn(host, SOCIAL_HOSTS)) return "social";
  if (hostIn(host, REFERENCE_HOSTS)) return "reference";
  if (hostIn(host, OFFICIAL_HOSTS) || /\.gov(?:\.[a-z]{2})?$/u.test(host)) return "official";
  if (NOTICE_WORDS.test(text(row.title))) return "notice";
  if (hostIn(host, NEWS_HOSTS)) return "news";
  return "unknown";
}

/** The order a person accepts sources in, for an answer whose figure or fact has to be checkable. */
const RANK: Record<SourceKind, number> = { official: 0, news: 1, reference: 2, unknown: 3, notice: 4, social: 5 };

export type RankedRow = {
  row: SourceRow;
  kind: SourceKind;
  /** The page's own date, as YYYY-MM-DD, or "" when it states none. */
  published: string;
};

/**
 * The rows, each labelled and ordered by what a person would accept. The provider's own order is kept
 * inside each class, because it is the only relevance judgement anybody made.
 */
export function rankSources(rows: readonly SourceRow[]): RankedRow[] {
  return rows
    .map((row, index) => {
      const published = /^20\d{2}-\d{2}-\d{2}/u.test(text(row.published_date)) ? text(row.published_date).slice(0, 10) : "";
      return { row, kind: classifySource(row), published, index };
    })
    .sort((a, b) => (RANK[a.kind] !== RANK[b.kind] ? RANK[a.kind] - RANK[b.kind] : a.index - b.index))
    .map(({ row, kind, published }) => ({ row, kind, published }));
}

/**
 * The plain sentence for a search that asked for today and got something older.
 *
 * It takes two facts and compares them: the newest date any row states, and the account's own date. There
 * is no reading of the question in it. The caller decides whether the sentence applies, and it does so
 * from the day window the model asked the tool for - not from a word list over the sentence.
 */
export function dateClause(newest: string, today: string, arabic = true): string {
  if (!newest) {
    return arabic
      ? "المصادر اللي وصلتني مكتوب عليها تاريخ، فمش هقولك إنها النهاردة."
      : "The sources I got carry no date, so I will not call them today's.";
  }
  if (!today || newest >= today) return "";
  return arabic
    ? `أحدث مصدر عندي بتاريخ ${newest}، مش النهاردة.`
    : `The newest source I have is dated ${newest}, not today.`;
}

/**
 * The sentence a price answer owes when its newest price is older than its subject allows.
 *
 * The news sentence above fires when the newest row is older than today, and only when the search asked for
 * a day window. A price is different: two days is old for a currency and not for a tonne of iron, and the
 * search may not have asked for a window at all. So the subject decides, and the sentence names the date
 * instead of letting the answer say «النهاردة».
 *
 * It says nothing about the row being removed: the old price stays in the list, because an old price is
 * real information and "I found nothing" would be a worse answer than "this is dated 30 September".
 */
// Named "Sentence" on purpose: the gate that keeps every sentence in docs/voice/canned-lines.md finds its
// subjects by name, so a function called "priceDateClause" that writes a sentence was invisible to it. The
// name is what signs the guard, and the guard is the thing that stops a line reaching a person unreviewed.
export function priceDateSentence(newest: string, today: string, question: string): string {
  if (!asksForPrice(question)) return "";
  const subject = priceSubjectFor(question);
  if (subject.maxAgeDays === null) return "";
  if (!newest) return "";
  if (!isTooOld(newest, today, subject.maxAgeDays)) return "";
  return `أحدث سعر عندي بتاريخ ${newest}، مش النهاردة.`;
}

/** The label a person reads next to a row, or "" for the ordinary page nobody had to classify. */
export function sourceLabel(kind: SourceKind, arabic = true): string {
  if (kind === "news") return arabic ? "خبر" : "news";
  if (kind === "official") return arabic ? "رسمي" : "official";
  if (kind === "reference") return arabic ? "مرجع" : "reference";
  if (kind === "notice") return arabic ? "إعلان فعالية، مش خبر" : "an events notice, not news";
  if (kind === "social") return arabic ? "بوست سوشيال" : "a social post";
  return "";
}

/**
 * The block the loop's search step hands back: the same rows, labelled and ordered, with the date
 * sentence when the search asked for a day window and the newest row is older.
 *
 * The row's link stays on the row's own line, which is the other thing the measurement found: a source
 * that is present and dropped is the same failure as a source that was never found.
 */
export function labelledSearchBlock(
  rows: readonly SourceRow[],
  options: { today: string; dayWindow?: boolean; arabic?: boolean },
): { block: string; newest: string; kinds: SourceKind[] } {
  const arabic = options.arabic ?? true;
  const ranked = rankSources(rows).slice(0, 5);
  const newest = ranked.map((row) => row.published).filter(Boolean).sort().at(-1) ?? "";
  const lines = ranked.map((row, index) => {
    const title = text(row.row.title) || text(row.row.url);
    const label = sourceLabel(row.kind, arabic);
    const date = row.published ? ` — ${row.published}` : (arabic ? " — من غير تاريخ" : " — no date");
    return `${index + 1}. ${label ? `[${label}] ` : ""}${title}${date}\n${text(row.row.url)}`;
  });
  const rule = arabic
    ? "اللي عليه [إعلان فعالية] أو [بوست سوشيال] مش مصدر للخبر ده. ولو حاجة مش موجودة في السطور دي، قول إنك ملقتهاش."
    : "A row marked as an events notice or a social post is not a source for this. If it is not in these lines, say you did not find it.";
  const dated = options.dayWindow ? dateClause(newest, options.today, arabic) : "";
  const block = [...lines, rule, ...(dated ? [dated] : [])].join("\n\n");
  return { block, newest, kinds: ranked.map((row) => row.kind) };
}

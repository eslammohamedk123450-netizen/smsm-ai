// The date the turn is happening on, handed to the loop by the caller.
//
// The loop was told nothing about the date, so a question about «النهارده» went to search anchored to
// a date the model invented: on 15 December 2026 the first query was "latest artificial intelligence
// AI news Egypt today June 2025". Her reply opened with the truth - the dates in the results were
// muddled, so she would not present a poorly dated item as today's news. She behaved correctly under
// a defect we put in her path; this hands her the real date instead of letting her invent one.
//
// The line carries the date three ways on purpose: Arabic for his words, English and ISO because a
// search query built from it has to be a date a search engine recognises.

/** The account's zone when the caller does not name one. The product is Egypt-only tonight. */
export const DEFAULT_TURN_TIMEZONE = "Africa/Cairo";

/** A zone the runtime accepts, or the default. An unreadable zone must not cost the turn. */
export function safeTimezone(timezone?: string | null): string {
  const candidate = String(timezone ?? "").trim();
  if (!candidate) return DEFAULT_TURN_TIMEZONE;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: candidate }).format(new Date());
    return candidate;
  } catch {
    return DEFAULT_TURN_TIMEZONE;
  }
}

/** The account's own date as YYYY-MM-DD: what a "today" question is measured against. */
export function todayIso(now: Date, timezone?: string | null): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: safeTimezone(timezone),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/**
 * The date and the local time in the account's zone, in words a search query can use.
 *
 * Latin digits everywhere: `ar-EG` alone formats 15 as ١٥, and a date written in Arabic-Indic digits
 * is not one a search engine reads back as a date.
 */
export function currentDateLine(now: Date, timezone?: string | null): string {
  const zone = safeTimezone(timezone);
  const format = (locale: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { timeZone: zone, ...options }).format(now);
  const arabic = format("ar-EG-u-nu-latn", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const english = format("en-GB", { day: "numeric", month: "long", year: "numeric" });
  const iso = format("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" });
  const clock = format("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
  return [
    `التاريخ النهارده: ${arabic} — ${english} — ${iso}، والساعة ${clock} بتوقيت ${zone}.`,
    "أي «النهارده» أو «دلوقتي» في طلبه معناه التاريخ والوقت ده، وما تخترعيش تاريخ تاني.",
    // The rule, not the habit. Measured on v37: she knew the date and put it in the price query,
    // then searched «أخبار الذكاء الاصطناعي في مصر» with no date at all for a «النهارده» question,
    // and the results came back unrelated. The date she is given belongs in the query itself.
    `ولو البحث عن حاجة حصلت النهارده أو دلوقتي، التاريخ ده يدخل في صيغة البحث زي ما هو مكتوب — ${english} أو ${iso} — مش كلمة «النهارده» لوحدها.`,
    "ولو النتائج اللي رجعت قديمة أو تاريخها مش واضح، قولي كده بدل ما تقدّميها كخبر النهارده.",
  ].join(" ");
}

// The time window a search runs with, and the one case it must not have.
//
// Measured 21 Dec, the same query «سعر آيفون 17 برو 256 جيجا مصر» against the same provider:
//   time_range=week  -> instagram, facebook, lesnumeriques (fr), oficinadanet (br), heise (de)
//   no time_range    -> ahram, fawsil, masrawy, almasryalyoum, mobizil, alarabiya
// and the source policy then kept five of six. A price page is updated over months, so a one-week filter
// removes exactly the pages that carry the number. A price is not news: its date is measured by the
// freshness rule on the page itself, not by a provider filter that drops the page before it is read.
// News keeps its range - the news question passed with it.

export function searchTimeRange(
  asked: unknown,
  options: { priceQuestion: boolean; allowed: ReadonlySet<string> },
): string | null {
  if (options.priceQuestion) return null;
  const range = typeof asked === "string" ? asked : String(asked ?? "");
  return options.allowed.has(range) ? range : null;
}

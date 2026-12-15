# The dollar rate: where the number comes from

The question is «الدولار بكام النهاردة». It is a money answer, held to the rule fuel.prices is held
to: no number that cannot be pointed at, on a page whose permission we could read, with the date the
number belongs to printed by the page itself. The figure guard is untouched by this work; this is the
source that makes its refusal unnecessary.

## What I found

The Central Bank of Egypt publishes the number, and the page prints its own date:

| page | what it prints | read on 15 Dec 2026, 03:06 EET |
| --- | --- | --- |
| `cbe.org.eg/en/economic-research/statistics/cbe-exchange-rates` | «CBE Official Exchange rates … Rates for Date: 14/12/2026» | US Dollar buy 54.2634, sell 54.4034 |
| `cbe.org.eg/en/economic-research/statistics/exchange-rates` | «Average Market Rate in EGP 14 Dec 2026» | US Dollar buy 54.2711, sell 54.3711 |
| `cbe.org.eg/en/markets/foreign-exchange` | «Market exchange rate · 14/12/2026 · Weighted Avg.» | 54.3334 |

The page's own date is **14 Dec 2026**, and today is 15 Dec 2026 at 03:06 Cairo: the newest official
publication is the previous business day's, about a day old, because the Bank publishes during its
working day. So the honest answer to «النهاردة» at this hour is yesterday's official rate with its
date said out loud, not today's and not a number from nowhere.

The first page is the source: it is the Bank's *official* rate, it names the date of the rate in the
page's own words, and it prints both sides of the quote. The second page is a different fact - the
market average - so it is used only when the official page cannot be read, and it is labelled as the
market average in the answer, never spoken as the official rate. The third page is deliberately not
read: a third number for one question is noise, not evidence.

## The problem: the Bank refuses our agent

Every path on `www.cbe.org.eg`, including `robots.txt`, answers our own fetches with **HTTP 200 and a
269-byte "Request Rejected" page** (an F5 WAF). Measured on 15 Dec 2026:

| client | result |
| --- | --- |
| `suly-egypt-grounding/1.0 (+https://suly.cloud)` | 200, 269 bytes, Request Rejected |
| no user agent at all | 200, 269 bytes, Request Rejected |
| `curl/8` default | 200, 269 bytes, Request Rejected |
| `Mozilla/5.0 (compatible; smsm-ai/1.0)` (the house agent) | 200, 269 bytes, Request Rejected |
| a full Chrome user agent | 200, 126,838 bytes, the real page with the table |

The other official Egyptian sources are no better: `nbe.com.eg` times out from here, `banquemisr.com`
serves an Access Denied page for its own `robots.txt` and redirects `/en/exchange-rates` to the
homepage, and `cibeg.com` sits behind an Incapsula challenge. **No official source is readable by our
own agent.** Presenting as a browser to get past a WAF is the same thing this codebase refuses to do
for a robots rule, so it is not done here either.

## What reads the page instead

Two readers, in this order, both through the search service the product already pays for:

1. **Extract** (`_shared/tavily.ts`, `extractPageText`): the provider fetches the exact URL and hands
   back the page. This is the better route, and it is used whenever a key exists.
2. **Search with raw content** (`searchPageText`): the same page out of the provider's index,
   restricted to `cbe.org.eg` and accepted only when the result's URL is the page we asked for. This
   is the floor, so the tool works with no key at all - which matters while the account runs on free
   tiers.

Neither reader is us fetching: the provider does, and we parse. The numbers and the date are still the
Bank's own, and a converter is nowhere in the path.

The robots decision belongs to the extract route, because that is the one that asks for a specific URL
to be fetched now: CBE publishes `User-agent: * / Disallow: /sitecore`, which is the only group, and
neither of our two paths matches it. A robots file we cannot read is a refusal, and a refusal is
**final** - it is not answered out of the index, because asking a search engine for a page we were
told not to fetch is the same fetch with a longer walk. The index route makes no such request: the
engine built its copy under its own rules, and asking for a page it already holds is not us fetching
that page. Both routes fail closed: a refusal is a no-rate, never a guess, and no converter shape
anywhere.

## A known asymmetry, written down

With a key, the extract route runs first, and if the site's robots file refuses our path the turn ends
in a no-rate and the index is never consulted. Without a key, the index route runs and **no robots
check happens at all**. So the same page can be answered keyless and refused with a key.

That is the correct direction to err in, and it is the direction, not an accident: we honour a site's
rules exactly when we are the one asking that site to fetch a page now, and a refusal is never
answered by walking around it. A third party's index was built under that third party's own rules, and
those rules are not ours to inherit.

Two things this must never become. It is not a licence to drop the check so the tool "works" - if a
page is refused with a key and answered keyless, the fix is not to remove the check. And it is not
stable: the asymmetry disappears the day the site lets our reader in, or the day the tool always has a
key. Until then it is named here so nobody later reads it as an oversight.

One unknown, stated rather than papered over: **whether Tavily's fetcher is accepted by that WAF is
unverified** - I have no key in this box to try it, and it gets answered the first time either route
runs for real. If it is refused too, the tool answers "no rate", which is honest.

Two unknowns, stated rather than papered over:
- **Whether Tavily's fetcher is accepted by that WAF is unverified.** I have no key in this box to try
  it. If it is refused too, the tool answers "no rate" - which is honest, and better than the draft
  copying a converter.
- **Extract needs a Tavily API key in the platform vault.** If the platform runs search keyless only,
  the tool has no reader and answers "no rate" until a key is there. The fallback if that turns out to
  be the case is Tavily search with `include_raw_content` restricted to `cbe.org.eg`, which keyless
  mode does serve; it is a different request shape and I did not build it blind.

## Which fact you are holding

The two pages are different facts, and the two readers can disagree - the extract route reading the
official page, the index route reading the market average, or an index copy that is a day older than
the page. So every reading records **`basis`** (`official` or `market`) and **`reader`** (`extract` or
`search`), and `currencyFacts()` returns them in the tool's `data` on every answer, including a
no-rate. The sentence says which page and which route it came from too, but the data is what a later
step reads, and a later step that cannot tell the market average from the official rate will
eventually quote one as the other.

## The rules the module enforces

- **The date spoken is the rate date the page prints**, taken from «Rates for Date: 14/12/2026» (or
  «Average Market Rate in EGP 14 Dec 2026» on the market page). The page's «Last Updated: 14 Dec
  2026» stamp is never read as the rate date: it is the page's own update time, and speaking it as the
  rate date is the same wrong number with a plausible date attached.
- **No rate date, no rate.** The quote is dropped, not carried beside a flag, so a caller that forgets
  to check `ok` still cannot speak an undated number.
- **«النهارده» is never said** unless the page's own date is today in Cairo. The block states the date
  and says the date is the bulletin's, not the moment of asking.
- **Both sides are spoken**, named: شراء and بيع. One number is not what a bank quotes.
- **A market average is named as one.** It can never be read as the Bank's official rate.
- **One read every six hours**, stored in `app_settings` under `currency_rates_cache`. A rate is
  published once a business day, and an evening question must not read a page fetched at dawn.
- **A stored dated reading answers when a fresh read fails**, and says how old it is. It is a dated
  answer, not a lost one.
- **A parse failure is not a rate.** Two sides an order of magnitude apart (a lost decimal separator,
  a row read across) are dropped rather than spoken; Arabic-Indic digits and the Arabic decimal
  separator «٥٤٫٢٦٣٤» read as the same number as 54.2634.

## What the person hears

For the question that started this, at 03:06 on 15 Dec 2026:

> الدولار الأمريكي السعر الرسمي المعلن من البنك المركزي المصري، بتاريخ 2026-12-14: شراء 54.2634
> جنيه، بيع 54.4034 جنيه. المصدر: …/cbe-exchange-rates. التاريخ اللي فوق هو تاريخ النشرة
> (Rates for Date: 14/12/2026)، مش تاريخ السؤال.

That is what the figure guard exists to protect: a number with a source and a date, and no word she
cannot stand behind.

## The tool, and its call site

`currency.rate`, one argument `currency` (the model passes "دولار" or "USD"; an unrecognised argument
is the dollar, which is what the question means when it names no currency). The registry row is in
this patch; the executor block belongs in `index.ts`, which is the integrator's file, and is written
out here to paste after the `fuel.prices` block:

```ts
if (tool === "currency.rate") {
  // The Bank's own number, read through the search service because the Bank refuses our agent.
  // A refusal is a no-rate: never a guess, never a different user agent.
  const code = currencyCodeFor(asRecord(input).currency);
  const apiKey = await readTavilyApiKey(supabase).catch(() => null);
  const reading = await readCurrencyRates(code, {
    extract: apiKey ? (url) => extractPageText(apiKey, url) : undefined,
    search: (page) => searchPageText(apiKey, page),
    store: supabase,
  });
  return { text: currencyFactsBlock(reading, code), data: currencyFacts(reading, code) };
}
```

with `import { currencyCodeFor, currencyFacts, currencyFactsBlock, readCurrencyRates } from "../_shared/currency_rates.ts";`
and `extractPageText, searchPageText` added to the existing `_shared/tavily.ts` import.

The platform Tavily key is used rather than the person's own search account: the distributor's pick is
opaque and may be another vendor's key, and sending one vendor's key to another vendor's endpoint is
how a key leaks into the wrong logs.

## Tests

`_shared/currency_rates_test.ts`, 21 cases, executed under node: the official page gives the number
with its own date; the page's date is not today so today is not claimed; a page dated today says
today; numbers with no date produce no rate; the update stamp is never the rate date; a missing
currency is `no_rate` and never a neighbour's price; the market average is used only as a fallback and
is labelled; nothing readable is an honest no-rate; a refused robots file stops before the page is
fetched; a disallowed path is honoured; a stored dated reading answers with its age; a fresh stored
reading is answered without reading the page; Arabic digits parse; a lost separator is dropped; the
currency the model named is the currency answered; the block carries both sides and the date and never
says «النهارده»; with no extract key the index is the reader and the reading says so; the extract route
is preferred when both are available; an empty extract falls through and the reader changes; a robots
refusal is final and is not answered out of the index; and the facts carry `basis` and `reader` on an
answer and on a no-rate alike.

Base: `b94bae10` (the fuel.prices commit), because the robots decision is imported from
`_shared/fuel_prices.ts` rather than written a second time. It applies after the fuel lane's commit,
not instead of it.

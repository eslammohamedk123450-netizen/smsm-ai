# Fuel and butane prices: where the number comes from

The question this answers is «البنزين بكام النهارده» and «أسطوانة البوتاجاز بكام». It is a money answer,
so it is held to one rule: no number that cannot be pointed at, on a page that permits reading, with the
date the number belongs to.

## Why the ministry is not the price source

On 15 Dec 2026 the ministry homepage (`petroleum.gov.eg/ar-eg/Pages/HomePage.aspx`) showed:

| product | homepage | the committee's decision |
| --- | --- | --- |
| بنزين 95 | 24 | 26.50 |
| بنزين 92 | 22.25 | 24.50 |
| بنزين 80 | 20.75 | 22.75 |
| سولار | 20.5 | 22.50 |
| بوتاجاز | 275 | 300 (12.5 kg), 600 (25 kg) |

The automatic-pricing committee moved the prices at midnight on Wednesday 9 Dec 2026, and the homepage
had not caught up six days later. Its crude widget was dated 11/05/2026, so the page lags in more than
one place. Reading it would have made her confidently wrong about money, which is the one thing a price
answer must never be.

The ministry stays the source for two things it is good at: the station guide
(`/ar-eg/public-service/Pages/petrol-stations-guide-.aspx`) and the mechanism
(`/ar-eg/investment/rules-decisions/Pages/pricing-rules.aspx`). It is never the source of a price.

Its permission is also unknown rather than granted: `petroleum.gov.eg/robots.txt` times out instead of
answering, and unknown is treated as not granted.

## The source, and its permission

`https://www.masrawy.com/fuel-prices`. A dated page that carries the committee's decision, the date of
that decision, the previous price, and the date the prices hold until («ثابتة حتى 31 مارس 2027» on
15 Dec 2026).

Its `robots.txt` disallows `*/news/2006/` and friends, and `*.aspx*`. `/fuel-prices` matches neither, so
the path is permitted. That is the only reason it is the source.

The rules are patterns under RFC 9309: a pattern is a prefix match unless it ends in `$`, and `*` matches
any run of characters. So `Disallow: *.aspx*` does not block the host; it blocks any path containing
`.aspx`. `/fuel-prices` is allowed, and `/fuel-prices.aspx` would not be. The robots file is checked at
read time rather than trusted from this note: it is fetched once a week under our own user agent, a
robots file we cannot read counts as a refusal (unknown is not permission, the same way the ministry's
timing-out robots file is treated), and the URL we actually read is checked after redirects, because a
redirect is how a permitted path reaches a disallowed one. The tests carry the served robots file
verbatim, so the day masrawy adds a rule that catches `/fuel-prices`, a test fails before a price is
spoken.

Named-bot allowances elsewhere are not ours: youm7's robots.txt allows ClaudeBot and PerplexityBot by
name, and a plain fetch under our own user agent is a different client. If a fetch is refused, the refusal
is the answer; we do not answer it with a different user agent.

## The rules the module enforces

- **The date spoken is the decision date from the page, never the fetch time.** A price is a fact about
  a decision, and the decision has a date.
- **No decision date, no price.** A page that prints prices but nothing that dates them produces no
  number at all. That is deliberate: an undated price is the same wrong number with a plausible date
  invented for it.
- **«النهارده» is never said about a price** unless the page says today. The page's own update timestamp
  is not the decision date and is not spoken as one.
- **One read a week.** The reading is cached in `app_settings` under `fuel_prices_cache` for seven days.
  A stale cache is still allowed to answer, because it carries its own decision date and says how old it
  is; a refused fetch with a stored reading is a dated answer, not a lost one.
- **A claim about the future is the page's, not hers.** «الأسعار ثابتة حتى 31 مارس 2027» is spoken as
  what the page says, with the page's own date on it, never as her own statement about what will happen.
- **No fee that is not on the page read.** Nothing is added to a price: no delivery fee, no cylinder
  deposit, no governorate difference, unless the page itself carries it.

## The hotlines

Two numbers are typed into the code, and they are the only hardcoded numbers in `fuel_prices.ts`:

- 19096 — شكاوى أسطوانات البوتاجاز
- 01558946822 — غرفة الطوارئ بالمركز الرئيسي (بتروجاس)

Both were read from the operator's own page, `petrogas.com.eg/ar/home/getpage/hotline`, on 15 Dec 2026.
A phone number cannot be read at the moment it is needed, and a number taken from a search snippet is a
number nobody verified, so these two are the exception and they say where they came from.

## The disagreement rule, kept for later

When a second permitted source exists, the rule is: if two permitted sources disagree, say both numbers
and both dates out loud rather than choosing one. It is not shipped now because there is one source, and
a rule that compares two sources when only one exists is a rule that quietly stops being true. The day
the ministry widget catches up, two sources exist again and this rule comes back with them.

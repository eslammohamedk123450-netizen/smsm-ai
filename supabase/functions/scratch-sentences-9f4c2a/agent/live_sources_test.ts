// supabase/functions/ai-router/agent/live_sources_test.ts
//
// The list is only worth having if it is narrow, verified, and only used where it belongs. Each
// domain below was fetched live before it went in; this file pins which subjects get one and, just
// as important, which do not.

import { liveSourceDomains, liveSubjectOf } from "./live_sources.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

Deno.test("a rate, a score and a forecast each get their own publishers, at most two", () => {
  const currency = liveSourceDomains("سعر الدولار النهارده في مصر؟");
  check(currency?.length === 2, `expected two currency publishers, got ${currency?.length}`);
  check(currency?.includes("xe.com") === true, "the live converter is missing from the currency list");
  check(currency?.includes("cbe.org.eg") === true, "the central bank is missing from the currency list");

  const sports = liveSourceDomains("نتيجة مباراة الأهلي النهاردة");
  check(sports?.length === 2, `expected two sports publishers, got ${sports?.length}`);
  check(sports?.includes("yallakora.com") === true, "the Egyptian football site is missing");
  check(sports?.includes("flashscore.com") === true, "the live score site is missing");

  const weather = liveSourceDomains("الطقس في القاهرة بكرة");
  check(weather?.length === 1, `expected the one verified weather publisher, got ${weather?.length}`);
  check(weather?.[0] === "accuweather.com", `unexpected weather publisher: ${weather?.[0]}`);

  for (const list of [currency, sports, weather]) {
    check((list?.length ?? 0) <= 2, "more than two publishers for one subject");
  }
});

Deno.test("a request that names none of the three subjects gets no list at all", () => {
  check(liveSubjectOf("لخص لي التقرير ده") === null, "a summary request was given a subject");
  check(liveSourceDomains("لخص لي التقرير ده") === null, "a summary request was given a publisher list");
  // A price in pounds is not a rate question: "جنيه" alone must not route to a currency publisher.
  check(liveSourceDomains("بكام كيلو الطماطم بالجنيه النهاردة") === null, "a tomato price was treated as an exchange rate");
  // An exam result is not a football score.
  check(liveSourceDomains("نتيجة الثانوية العامة امتى") === null, "an exam result was treated as a football score");
});

Deno.test("the subjects are recognised in both languages", () => {
  check(liveSubjectOf("exchange rate usd to egp today") === "currency", "English rate question missed");
  check(liveSubjectOf("Arsenal match score tonight") === "sports", "English score question missed");
  check(liveSubjectOf("weather forecast for Cairo tomorrow") === "weather", "English forecast missed");
});

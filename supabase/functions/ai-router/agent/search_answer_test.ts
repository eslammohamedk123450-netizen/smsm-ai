import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { answerDeniesSearchRan, claimsSearchRan, composeSearchAnswer, guardSearchClaims, replaceDeniedSearchAnswer } from "./search_answer.ts";

Deno.test("search answer: the denial the person actually saw is caught", () => {
  const seen = "عذراً، لا أملك القدرة على تصفح الويب حالياً لجلب السعر الفوري للبيتكوين بدقة، حيث أن أداة البحث غير متوفرة لدي في هذه اللحظة.";
  assertEquals(answerDeniesSearchRan(seen), true);
  assertEquals(answerDeniesSearchRan("I cannot browse the web right now."), true);
  assertEquals(answerDeniesSearchRan("The search tool is not available."), true);
});

Deno.test("search answer: a real answer that mentions sources is not a denial", () => {
  assertEquals(answerDeniesSearchRan("سعر البيتكوين الآن حوالي 97 ألف دولار حسب CoinMarketCap."), false);
  assertEquals(answerDeniesSearchRan("Bitcoin is around $97,000 according to CoinMarketCap."), false);
});

Deno.test("search answer: rows become an answer with their links, and empty rows become nothing", () => {
  const rows = [
    { title: "Bitcoin price", url: "https://example.com/btc", content: "BTC trades near 97000 USD today.", published_date: "2026-12-09" },
    { title: "No url row", url: "", content: "ignored" },
  ];
  const answer = composeSearchAnswer(rows, true);
  assertEquals(answer.includes("https://example.com/btc"), true);
  assertEquals(answer.includes("97000"), true);
  assertEquals(composeSearchAnswer([], true), "");
});

// Row 32 of the failure matrix: a search that ran, and a draft that says searching is impossible.
Deno.test("search answer: a draft that denies a search which ran is replaced by the rows", () => {
  const rows = [{ title: "سعر الذهب النهارده", url: "https://example.com/gold", content: "عيار 21 بـ 4,150 جنيه" }];
  const draft = "لا أستطيع تصفح الويب، فمش قادر أجيب السعر الحالي.";
  const result = replaceDeniedSearchAnswer(draft, rows, true);
  assert(result.replaced, "the denial is replaced, so the turn records search_answer_replaced");
  assert(result.content.includes("https://example.com/gold"), "the answer is built from the row's link");
  assert(!answerDeniesSearchRan(result.content), "the served answer no longer denies the search");
});

Deno.test("search answer: a real answer over the same rows is left exactly as it is", () => {
  const rows = [{ title: "Gold", url: "https://example.com/gold", content: "4,150 EGP" }];
  const draft = "سعر عيار 21 النهارده 4,150 جنيه حسب المصدر.";
  const result = replaceDeniedSearchAnswer(draft, rows, true);
  assert(!result.replaced, "nothing to replace: the draft does not deny the search");
  assertEquals(result.content, draft);
});

Deno.test("search answer: a denial with no rows to build from keeps the draft", () => {
  const draft = "لا أستطيع تصفح الويب.";
  const none = replaceDeniedSearchAnswer(draft, [], true);
  assert(!none.replaced, "no rows means nothing to replace it with");
  assertEquals(none.content, draft);
  const unusable = replaceDeniedSearchAnswer(draft, [{ title: "", url: "", content: "" }], true);
  assert(!unusable.replaced, "rows without a link cannot make an answer");
  assertEquals(unusable.content, draft, "and the person is not left with an empty reply");
});

Deno.test("a search claimed as a noun phrase is still a claim", () => {
  // 18 Dec: «البحث اللي عملته رجع من غير أي نتيجة» on a turn where no tool ran. The verb patterns
  // could not see it - the act was named by a relative clause, not by a past-tense verb.
  for (const said of [
    "مش قادر أجهز الإيميل: البحث اللي عملته رجع من غير أي نتيجة أقدر أستخدمها.",
    "النتايج اللي رجعت مفيهاش حاجة عن الشركة.",
    "المصادر اللي جبتها مش فيها الرقم.",
  ]) {
    assertEquals(claimsSearchRan(said), true, `the claim was not seen: ${said}`);
    assertEquals(guardSearchClaims(said, false, true).withheld, true, `the claim was served: ${said}`);
  }
  // And with a search that really ran, the same sentence stands: the guard is gated on the event.
  assertEquals(guardSearchClaims("البحث اللي عملته رجع من غير أي نتيجة.", true, true).withheld, false);
});

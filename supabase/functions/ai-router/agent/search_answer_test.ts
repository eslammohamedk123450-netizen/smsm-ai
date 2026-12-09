import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { answerDeniesSearchRan, composeSearchAnswer } from "./search_answer.ts";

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

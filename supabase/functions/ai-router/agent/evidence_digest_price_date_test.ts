import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildEvidenceDigest } from "./evidence_digest.ts";

// v607, 20 Dec: «الدولار بكام النهاردة» was answered «52.02 / 52.12» from the Central Bank, source dated
// 2026-09-30, beside the word «النهاردة». The row stays in the list - an old price is real information -
// and the sentence carries its date instead.

const NOW = new Date("2026-12-20T09:00:00Z");

function entry(url: string, published: string | null, content = "سعر الدولار 52.02 جنيه") {
  return {
    tool: "web.search",
    result: JSON.stringify({
      status: "executed",
      data: {
        answer: "",
        results: [{ title: "أسعار العملات", url, content, published_date: published }],
      },
    }),
  };
}

const CBE = "https://www.cbe.org.eg/ar/exchange-rates";

Deno.test("a currency price 81 days old is not left to say «النهاردة»: the sentence names its date", () => {
  const digest = buildEvidenceDigest([entry(CBE, "2026-09-30")], { now: NOW, question: "الدولار بكام النهاردة؟" });
  assert(digest.includes("2026-09-30"), digest);
  assert(digest.includes("مش النهاردة"), digest);
  assert(digest.includes(CBE), `the row was removed instead of dated: ${digest}`);
});

Deno.test("a currency row from yesterday says nothing extra", () => {
  const digest = buildEvidenceDigest([entry(CBE, "2026-12-19")], { now: NOW, question: "الدولار بكام النهاردة؟" });
  assertEquals(digest.includes("مش النهاردة"), false, digest);
});

Deno.test("twenty days is old for a currency and not for iron", () => {
  const iron = entry("https://www.youm7.com/iron", "2026-11-30", "سعر طن الحديد 38000 جنيه");
  const asIron = buildEvidenceDigest([iron], { now: NOW, question: "سعر الحديد النهاردة؟" });
  assertEquals(asIron.includes("مش النهاردة"), false, `iron was called stale: ${asIron}`);
  const asDollar = buildEvidenceDigest([iron], { now: NOW, question: "الدولار بكام النهاردة؟" });
  assert(asDollar.includes("مش النهاردة"), `a twenty-day row passed as a dollar price: ${asDollar}`);
});

Deno.test("an announced price carries no age: a 2024 cylinder is still the price", () => {
  const butane = entry("https://www.youm7.com/butane", "2024-06-01", "أنبوبة البوتاجاز 150 جنيه");
  const digest = buildEvidenceDigest([butane], { now: NOW, question: "أنبوبة البوتاجاز بكام؟" });
  assertEquals(digest.includes("مش النهاردة"), false, digest);
});

Deno.test("a news question gets no price sentence, and a call without the question behaves as before", () => {
  const news = entry("https://www.youm7.com/story/1", "2026-09-30", "خبر عن الاجتماع");
  const asNews = buildEvidenceDigest([news], { now: NOW, question: "إيه آخر الأخبار عن الاجتماع؟" });
  assertEquals(asNews.includes("مش النهاردة"), false, asNews);
  const withoutQuestion = buildEvidenceDigest([entry(CBE, "2026-09-30")], { now: NOW });
  assertEquals(withoutQuestion.includes("مش النهاردة"), false, withoutQuestion);
});

Deno.test("the day-window sentence still works when the search asked for a day", () => {
  const dayEntry = {
    tool: "web.search",
    result: JSON.stringify({
      status: "executed",
      data: {
        answer: "",
        window_days: 1,
        results: [{ title: "خبر", url: "https://www.youm7.com/story/2", content: "خبر", published_date: "2026-12-01" }],
      },
    }),
  };
  const digest = buildEvidenceDigest([dayEntry], { now: NOW });
  assert(digest.includes("مش النهاردة"), digest);
});

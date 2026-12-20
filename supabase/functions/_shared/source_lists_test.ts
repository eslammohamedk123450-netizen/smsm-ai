import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { classifyPriceSource, isPrimaryPriceSource } from "./egypt_grounding.ts";
import { applySourcePolicy } from "./source_policy.ts";

// The diff table (20 Dec, domain-diff.md) put the same url in front of both modules and got two verdicts.
// These four tests are the four kinds of disagreement it found, each with the row it found them on.

const row = (host: string) => ({ url: `https://${host}/page`, title: host, published: "2026-12-19", text: "سعر 100 جنيه" });
const priceVerdict = (host: string) => {
  const out = applySourcePolicy([row(host)], { subject: "price" });
  return [...out.kept, ...out.dropped][0];
};
const newsVerdict = (host: string) => {
  const out = applySourcePolicy([row(host)], { subject: "news" });
  return [...out.kept, ...out.dropped][0];
};

Deno.test("an Egyptian outlet without .eg is Egyptian: the list of names was incomplete, not the rule", () => {
  // Ten hosts the grounding calls news and the policy called foreign, because foreignness was decided by
  // absence from a list of seventeen names. Shorouk and Elbalad are not the BBC.
  const egyptian = [
    "shorouknews.com", "elbalad.news", "alborsanews.com", "amwalalghad.com", "masr360.com",
    "mobtada.com", "dostor.org", "alwafd.news", "aitnews.com", "enterprise.press",
  ];
  for (const host of egyptian) {
    const verdict = priceVerdict(host);
    assert(verdict.keep, `${host} is refused as foreign: ${verdict.why}`);
    assertEquals(verdict.why.includes("مش مصري"), false, `${host}: ${verdict.why}`);
  }
});

Deno.test("a listing page is a seller's price, not a market price: the grounding must know it", () => {
  // Seven hosts the policy refuses correctly and the grounding called "unknown", which means "primary".
  for (const host of ["aqarmap.com", "bayut.com", "contactcars.com", "hatla2ee.com", "mls.com.eg", "propertyfinder.eg"]) {
    assertEquals(classifyPriceSource(`https://${host}/x`), "marketplace", host);
    assertEquals(isPrimaryPriceSource(`https://${host}/x`), false, host);
  }
  assertEquals(classifyPriceSource("https://snapchat.com/x"), "social");
  assertEquals(isPrimaryPriceSource("https://snapchat.com/x"), false);
});

Deno.test("a marketplace is not a price source in any TLD: the .eg suffix does not make it one", () => {
  // The wildcard entries: the grounding refuses the marketplace whatever the suffix, the policy kept it as
  // soon as the domain was Egyptian. Same page, two verdicts.
  for (const host of ["jumia.com.eg", "noon.com.eg", "amazon.eg", "opensooq.com.eg", "pricena.com.eg"]) {
    assertEquals(isPrimaryPriceSource(`https://${host}/x`), false, host);
    const verdict = priceVerdict(host);
    assertEquals(verdict.keep, false, `${host} is kept as a price source: ${verdict.why}`);
  }
});

Deno.test("social is refused in both modes, not left to the foreign rule agreeing with it by accident", () => {
  // In news mode the foreign rule does not fire, and that was the only thing refusing a YouTube page - so
  // widening "Egyptian" later would have opened the door. The refusal is stated, not implied.
  for (const host of ["youtube.com", "youtu.be", "reddit.com", "linkedin.com", "t.me", "yaoota.com", "instagram.com"]) {
    for (const [mode, verdict] of [["سعر", priceVerdict(host)], ["خبر", newsVerdict(host)]] as const) {
      assertEquals(verdict.keep, false, `${host} is kept in ${mode} mode: ${verdict.why}`);
    }
  }
});

Deno.test("the two modules agree wherever the grounding refuses a page", () => {
  // The invariant the merge will be built on: if the grounding says a page may not be a source, the policy
  // does not keep it, in either mode. It does not run the other way: a foreign outlet is primary to the
  // grounding and refused by the policy on purpose.
  const hosts = [
    "youtube.com", "facebook.com", "tiktok.com", "reddit.com", "snapchat.com", "x.com",
    "alibaba.com", "amazon.eg", "jumia.com.eg", "noon.com.eg", "olx.com.eg", "opensooq.com.eg",
    "yaoota.com", "pricena.com.eg", "priceza.com.eg", "aqarmap.com", "bayut.com", "hatla2ee.com",
    "youm7.com", "masrawy.com", "cbe.org.eg", "shorouknews.com", "bbc.com",
  ];
  for (const host of hosts) {
    const url = `https://${host}/x`;
    if (isPrimaryPriceSource(url)) continue;
    assertEquals(priceVerdict(host).keep, false, `${host}: الجراوندنج بيرفض والسياسة بتحتفظ (سعر)`);
    assertEquals(newsVerdict(host).keep, false, `${host}: الجراوندنج بيرفض والسياسة بتحتفظ (خبر)`);
  }
});

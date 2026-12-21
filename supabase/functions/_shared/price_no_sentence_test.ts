import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

// Owner's finding, 21 Dec, turn 83155bd9 on v667: the source policy kept five rows, the figure gate
// rewrote the sentence, the freshness band cut it, and the person got «(url)» and a sources line.
// A price answer with no figure is not an answer - the sentence that says there is no figure is served.
//
// And the first version of this check was worse than the defect: it counted letters, and Arabic-Indic
// digits live inside the Arabic block, so «٥٠٫٨٥ جنيه» read as nine letters and a correct short answer was
// replaced by «مفيش رقم سعر». What the guard measures, it says here: a figure next to a currency word.

const withoutLinks = (content: string) => content.replace(/https?:\/\/\S+/gu, "");
const arabicLetters = (content: string) => (withoutLinks(content).match(/[\u0621-\u064A]/gu) ?? []).length;
const hasCurrencyFigure = (content: string) =>
  /[\d\u0660-\u0669][\d\u0660-\u0669.,٫]*\s*(?:جنيه|ج\.م|دولار|ريال|درهم|يورو|EGP|USD)/u.test(withoutLinks(content));
const replaced = (content: string) => !hasCurrencyFigure(content) && arabicLetters(content) < 12;

Deno.test("a short answer with a figure is served, not replaced", () => {
  assertEquals(replaced("٥٠٫٨٥ جنيه"), false, "a correct short price was replaced");
  assertEquals(replaced("٤١٠٠ جنيه للطن"), false, "a correct short price was replaced");
  assertEquals(replaced("الدولار بـ50.85 جنيه"), false);
});

Deno.test("a reply that is only a link and a sources header is replaced", () => {
  const body = "(https://fawsil.com/2026/12/iphone-17-price-egypt-december-2026.html)\n\nالمصادر:\n";
  assertEquals(replaced(body), true, "the empty shape reads as an answer");
});

Deno.test("a long reply with no figure is still an answer and stays", () => {
  const said = "مفيش رقم سعر أقدر أنقله من مصدر، ومش هقول رقم من دماغي، والأسعار بتختلف من موزع لموزع.";
  assertEquals(replaced(said), false, "the honest sentence was replaced by itself");
});

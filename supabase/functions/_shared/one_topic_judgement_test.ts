import { assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { PRESSURE_CODES, UNTRUSTED_SOURCES_ANSWER } from "./turn_failure.ts";
import { questionTopic } from "./question_topic.ts";
import { subjectOf } from "./source_policy.ts";

// One judgement about what a question is about, checked against every classifier that makes it.
//
// Measured 21 Dec, three times in one day: `\b` beside Arabic letters never fires, so a word list
// copied from `question_topic.ts` into `source_policy.ts` lost «كام» as a whole word while the
// original caught it. Two copies of one judgement gave the same question two answers, and nobody
// could say which one had decided. A new classifier joins this list, and a disagreement fails here.

const PHRASES: Array<{ said: string; price: boolean; why: string }> = [
  { said: "الدولار كام النهاردة", price: true, why: "«كام» as a whole word asks for a number" },
  { said: "الحديد كام", price: true, why: "«كام» alone at the end" },
  { said: "بكام الحديد النهاردة؟", price: true, why: "«بكام»" },
  { said: "سعر الدولار النهاردة", price: true, why: "«سعر»" },
  { said: "الساعة كام", price: false, why: "a time, not a number to spend" },
  { said: "الاجتماع بكرة الساعة كام؟", price: false, why: "a time, whatever word it asks with" },
  { said: "فين أقرب محطة؟", price: false, why: "a place" },
  { said: "إيه أخبار مصر النهاردة؟", price: false, why: "news" },
  { said: "مصاريف تجديد الرخصة في طنطا", price: false, why: "a local procedure with no number asked" },
];

Deno.test("every classifier agrees on what the question is about", () => {
  for (const phrase of PHRASES) {
    const byTopic = questionTopic(phrase.said) === "price";
    const bySubject = subjectOf(phrase.said) === "price";
    assertEquals(bySubject, byTopic, `the two classifiers disagree on «${phrase.said}» (${phrase.why})`);
    assertEquals(byTopic, phrase.price, `«${phrase.said}» should be price=${phrase.price} (${phrase.why})`);
  }
});

Deno.test("a search that refused every page says so, and does not say the request was not carried out", () => {
  // Owner's wording, 21 Dec. The general pressure line claims the request was not carried out; here it
  // was - the search ran and the pages were refused. A sentence that says the wrong thing is untrue,
  // not vague. And it ends with something the person can do.
  assertStringIncludes(UNTRUSTED_SOURCES_ANSWER, "البحث رجع صفحات مش موثوقة");
  assertStringIncludes(UNTRUSTED_SOURCES_ANSWER, "لو معاك لينك أو ملف");
  assertEquals(UNTRUSTED_SOURCES_ANSWER.includes("ما اتنفذش"), false, "it claims the request was not carried out");
  // A search failure is not an execution failure: the health counters read this list.
  assertEquals(PRESSURE_CODES.has("search_no_trusted_source"), true);
});

// supabase/functions/_shared/arabic_normalize_test.ts
//
// The sentences that failed, and the two rules the normaliser must never break: it does not guess, and
// it can only add matches.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  isNormalizedWord,
  matchesArabic,
  normalizeArabicText,
  normalizeToken,
} from "./arabic_normalize.ts";

Deno.test("the definite article is not part of the word", () => {
  assertEquals(normalizeToken("السيرة").stem, "سيره");
  assertEquals(normalizeToken("سيرة").stem, "سيره");
  assertEquals(normalizeToken("الذاتية").stem, "ذاتيه");
  // And the two forms meet in the middle, which is the whole point.
  assertEquals(normalizeToken("السيرة").stem, normalizeToken("سيرة").stem);
});

Deno.test("a possessive ending is not part of the word either", () => {
  assertEquals(normalizeToken("بريدي").stem, "بريد");
  assertEquals(normalizeToken("البريد").stem, "بريد");
  assertEquals(normalizeToken("مواعيدي").stem, "مواعيد");
  assertEquals(normalizeToken("مسودتها").stem, "مسودت");
});

Deno.test("the feminine marker is kept, so a word is not cut to nothing", () => {
  // «سيره» must not lose its final ه to the possessive rule: it is a ة that was unified, not a pronoun.
  assertEquals(normalizeToken("سيره").stem, "سيره");
  assertEquals(normalizeToken("مسوده").stem, "مسوده");
  assertEquals(normalizeToken("ملاحظه").stem, "ملاحظه");
});

Deno.test("a nisba adjective is not stripped into a different word", () => {
  // «عربي» is four letters: too short for the ي rule, so it stays a word.
  assertEquals(normalizeToken("عربي").stem, "عربي");
  assertEquals(normalizeToken("مصري").stem, "مصري");
});

Deno.test("it never guesses: a token it cannot reduce says so", () => {
  assertEquals(normalizeToken("hello").failed, "not_arabic");
  assertEquals(normalizeToken("hello").stem, null);
  assertEquals(normalizeToken("42").failed, "not_arabic");
  assertEquals(normalizeToken("ا").failed, "too_short");
  // A two-letter word is a word, not a fragment: «من» stays.
  assertEquals(normalizeToken("من").stem, "من");
  assertEquals(normalizeToken("").failed, "too_short");
  // A short word that happens to start with the article is left alone rather than cut to a letter.
  assertEquals(normalizeToken("الي").stem, "الي");
});

Deno.test("text normalisation keeps what it cannot reduce, and names it", () => {
  const result = normalizeArabicText("ظبطلي السيرة الذاتية وابعت hello على 42");
  assert(result.text.includes("سيره"), result.text);
  assert(result.text.includes("ذاتيه"), result.text);
  assert(result.text.includes("hello"), "a non-Arabic token must survive verbatim");
  assert(result.text.includes("42"), "a number must survive verbatim");
  assertEquals(result.failed.map((token) => token.raw).sort(), ["42", "hello"]);
  assertEquals(normalizeArabicText("").tokens, []);
});

Deno.test("a list written either way matches, and matching only ever grows", () => {
  const rawPattern = /(سيرة\s*ذاتية|cv)/iu;
  const normalizedPattern = /(سيره\s*ذاتيه|cv)/iu;
  const normalizedOf = (sentence: string) => normalizeArabicText(sentence).text;
  // The migrated list reaches every form, including the one that used to fail.
  for (const sentence of ["ظبطلي السيرة الذاتية", "عايز سيرة ذاتية", "update my CV"]) {
    assert(matchesArabic(normalizedPattern, sentence, normalizedOf(sentence)), `normalised list missed: ${sentence}`);
  }
  // The old list keeps what it already had...
  assert(matchesArabic(rawPattern, "عايز سيرة ذاتية", normalizedOf("عايز سيرة ذاتية")));
  // The failure itself: the two-word phrase does not match when the article sits on the second word.
  const phrase = /سيرة\s*ذاتية/iu;
  assertEquals(phrase.test("ظبطلي السيرة الذاتية"), false);
  assert(matchesArabic(phrase, "ظبطلي السيرة الذاتية", normalizedOf("ظبطلي السيرة الذاتية")) === false);
  // ...and the migrated phrase does, which is the whole fix.
  assert(matchesArabic(/سيره\s*ذاتيه/iu, "ظبطلي السيرة الذاتية", normalizedOf("ظبطلي السيرة الذاتية")));
});

Deno.test("an empty message matches nothing", () => {
  assertEquals(matchesArabic(/(سيره)/iu, ""), false);
  assertEquals(matchesArabic(/(سيره)/iu, "   "), false);
});

Deno.test("a word is normalised or it is not: half-written words fail the check", () => {
  assert(isNormalizedWord("سيره"));
  assert(isNormalizedWord("ذاتيه"));
  assert(isNormalizedWord("بريد"));
  assert(!isNormalizedWord("سيرة"), "the raw form must fail the check");
  assert(!isNormalizedWord("السيرة"));
  assert(!isNormalizedWord("بريدي"));
  assert(!isNormalizedWord("hello"));
});

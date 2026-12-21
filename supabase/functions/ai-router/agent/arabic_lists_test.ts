// supabase/functions/ai-router/agent/arabic_lists_test.ts
//
// The list side of the normaliser: a family that has been migrated is written in the form the
// normaliser produces, and both lists agree about it.
//
// A half-migrated list is the thing this file exists to prevent. If «سيرة ذاتية» stays raw in one list
// and becomes «سيره ذاتيه» in the other, the two disagree again and nobody can tell which one the
// sentence was supposed to reach. So a family is either in MIGRATED_FAMILIES and fully normalised, or it
// is not migrated at all, and the test fails on anything in between.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { isNormalizedWord, matchesArabic, normalizeArabicText } from "../../_shared/arabic_normalize.ts";
import { FAMILY_TERMS, needsToolWork } from "../../_shared/tool_need.ts";
import { FAMILY_OFFERS } from "./skill_tools.ts";

/**
 * The families whose lists have been moved onto the normaliser.
 *
 * Step 2 of the sweep grows this list as the two lists are unified into one. cv is first because it is
 * the family whose own name was unreachable: «ظبطلي السيرة الذاتية» matched nothing anywhere.
 */
const MIGRATED_FAMILIES: ReadonlyArray<string> = ["cv"];

const ARABIC_WORD = /[\u0621-\u064A]/u;

/** Every Arabic word inside a regex source, with groups flattened and escapes removed. */
function arabicWordsIn(source: string): string[] {
  return source
    .replace(/\(/g, "|")
    .replace(/\)/g, "|")
    .replace(/\?:/g, "")
    .split("|")
    .map((part) => part.replace(/\\[a-z]/gi, " ").replace(/[[\]^$*+?]/g, " ").trim())
    .flatMap((part) => part.split(/\s+/u))
    .filter((word) => word.length > 1 && ARABIC_WORD.test(word));
}

Deno.test("a migrated family is written in the normalised form in both lists", () => {
  for (const family of MIGRATED_FAMILIES) {
    const offer = FAMILY_OFFERS[family];
    assert(offer, `${family} is not a door family`);
    const terms = FAMILY_TERMS[family];
    assert(terms, `${family} is not in the work list`);
    for (const [listName, source] of [["FAMILY_OFFERS", offer.intent.source], ["FAMILY_TERMS", terms.source]] as const) {
      for (const word of arabicWordsIn(source)) {
        assert(
          isNormalizedWord(word),
          `${listName}.${family} has "${word}" in raw form: it can only match the raw text, so it silently misses the article and the possessive`,
        );
      }
    }
  }
});

Deno.test("a migrated family is named the same way in both lists", () => {
  // The words are allowed to differ, the form is not: every Arabic word in one list must be normalised
  // in the other too, or the two disagree the moment a person writes the article.
  for (const family of MIGRATED_FAMILIES) {
    const fromOffer = new Set(arabicWordsIn(FAMILY_OFFERS[family].intent.source));
    const fromTerms = new Set(arabicWordsIn(FAMILY_TERMS[family].source));
    for (const word of fromOffer) {
      assert(isNormalizedWord(word), `FAMILY_OFFERS.${family}: ${word}`);
    }
    for (const word of fromTerms) {
      assert(isNormalizedWord(word), `FAMILY_TERMS.${family}: ${word}`);
    }
  }
});

Deno.test("the sentence that failed still matches its family's own words in both lists", () => {
  // «ظبطلي السيرة الذاتية» matched nothing anywhere on 14 Dec. The lists still read this sentence for
  // the memory tag and for the link pre-route, so both still have to see it.
  const sentence = "ظبطلي السيرة الذاتية";
  assertEquals(needsToolWork(sentence), true, "the work list still misses it");
  assertEquals(matchesArabic(FAMILY_OFFERS.cv.intent, sentence, normalizeArabicText(sentence).text), true, "the door list still misses it");
  // And the plain forms still work, which is what the normaliser must never cost.
  assertEquals(matchesArabic(FAMILY_OFFERS.cv.intent, "عايز سيرة ذاتية", normalizeArabicText("عايز سيرة ذاتية").text), true);
  assertEquals(needsToolWork("عايز سيرة ذاتية"), true);
});

Deno.test("a family that has not been migrated keeps its own words working", () => {
  // The migration is incremental on purpose, so the raw lists must be untouched: if the normaliser ever
  // replaced them instead of being tried beside them, these would fail.
  for (const [family, sentence] of [["calendar", "شوف مواعيدي بكرة"], ["gmail", "اقرا آخر إيميل جالي"]] as const) {
    assertEquals(matchesArabic(FAMILY_OFFERS[family].intent, sentence, normalizeArabicText(sentence).text), true, `${family} lost "${sentence}"`);
  }
  assertEquals(needsToolWork("شوف مواعيدي بكرة"), true);
});

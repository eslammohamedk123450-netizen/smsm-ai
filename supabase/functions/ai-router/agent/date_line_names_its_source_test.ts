// The date line says where its date came from.
//
// Owner's finding 19 Dec: a turn said «بتاريخ ٢٠٢٦-٠٩-٢٠» about a shop page that prints no date at all.
// The number was the search engine's index date, presented as the source's date - an unsourced claim
// dressed as a documented one. A second measurement, the same day: the petroleum ministry page still
// showed 22.25 after the price rose to 24.50 on 10 Dec, so "an official source" is not "current".
//
// Three states, and the third is the one that keeps the other two honest: page, search index, and a date
// whose origin this turn cannot name - which is stated as such rather than given the page's authority.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

const ROUTER = await Deno.readTextFile(new URL("../index.ts", import.meta.url));

Deno.test("the clause names the page, the index, or says the origin is unknown", () => {
  assert(ROUTER.includes("(تاريخ الصفحة: ${sourceDate.date}${numeric})"), "a page date is no longer named as the page's");
  assert(ROUTER.includes("تاريخ فهرس البحث: ${sourceDate.date} — الصفحة نفسها مالهاش تاريخ مكتوب"),
    "an index date is no longer named as an index date");
  assert(ROUTER.includes("مصدر التاريخ مش معروف"), "a date of unknown origin is no longer flagged as unknown");
  assertEquals(ROUTER.includes("`(تاريخ أحدث مصدر: ${sourceDate.date}${sourceDate.clear"), false,
    "the old line is back: it called an index date the source's date with nothing said about where it came from");
});

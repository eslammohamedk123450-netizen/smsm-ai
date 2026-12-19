// A draft that carries its sources is published; withholding is for a claim with nothing behind it.
//
// Owner's rule, 19 Dec 12:28, after the 12:19 benchmark. T5: a search returned a price with its source
// and a date, the draft named the date and said plainly it could not confirm today's, the reviewer's
// freshness retry was the only writer left in the turn, and the person got «معنديش إجابة أضمنها» - a
// refusal instead of a sourced answer. The freshness retry exists for a number that stands on nothing.
//
// The assertion is on the source because the branch needs a live turn, a reviewer pool and evidence
// rows to run. What it pins is the condition: the retry that can end in a withholding is reached only
// when the draft has no rows behind it.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

const ROUTER = await Deno.readTextFile(new URL("../index.ts", import.meta.url));

Deno.test("the freshness retry is only for a draft with no sources", () => {
  assert(ROUTER.includes("const draftHasSources = figureRows().length > 0 && figureGuard(content, figureRows()).refused !== true;"),
    "the turn no longer asks whether the draft's numbers are backed by the rows");
  assert(ROUTER.includes("if (!draftHasSources && newest && daysBetween(newest.date, todayInCairo()) > 0 && claimsFreshWording(content)) {"),
    "the freshness retry runs on a sourced draft again, which is how a sourced answer became a refusal");
});

Deno.test("the condition is per claim, not per draft", () => {
  // A draft-level test would skip the retry for a mixed draft - one backed number beside an unbacked
  // one - and let the unbacked number ride through. The figure guard reads each figure against the
  // rows, so an unbacked figure is refused there, per number, and the retry is not the guard for it.
  assert(!ROUTER.includes("const draftHasSources = evidenceRows().length > 0;"),
    "the condition went back to the whole draft, so a mixed draft skips the retry for its unbacked number");
  assert(ROUTER.includes("figureGuard(content, figureRows()).refused !== true"),
    "the condition no longer asks the figure guard whether the draft's numbers are backed");
});

Deno.test("a sourced draft still gets its date stated, in the clause beside it", () => {
  // The retry was the only thing naming the date. With the retry skipped, the clause is what keeps the
  // date visible - so it must still be reached when the draft states no date of its own.
  assert(ROUTER.includes('if (sourceDate && extractSourceDate(content) === "") {'),
    "the date clause is gone, so a sourced draft can now be published with no date at all");
  assertEquals(ROUTER.includes("if (sourceDate && extractSourceDate(content) === \"\" && draftHasSources) {"), false,
    "the clause was narrowed to sourced drafts only - a draft with no rows still needs its date stated");
});

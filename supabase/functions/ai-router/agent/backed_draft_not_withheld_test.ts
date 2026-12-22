// A draft whose figures are in the rows is not withheld because the reviewer asked for a rewrite.
//
// Measured 19 Dec, T5 on v594: web.search ran, the draft carried a price with its source and its date,
// reviewer_retry_withheld fired, and the person got «مش معايا الرقم ده». v587 had already conditioned
// the figure guard on the evidence; the retry path was the door left open.
//
// The reviewer's own request is checked here too: the feedback that asked for 2,082,176 EGP as the
// price of an iPhone was reading an open-market listing and a Vietnamese site.

import { assertEquals } from "jsr:@std/assert@1";

const ROUTER = await Deno.readTextFile(new URL("../index.ts", import.meta.url));

Deno.test("the retry withholds only when the draft is not backed by the rows", async () => {
  // 20 Dec: the four outcomes moved into retryOutcome, so this asks the decision itself instead of
  // reading a slice of index.ts. The rule is unchanged - a draft whose figures the rows carry is
  // served, never withheld.
  const { retryOutcome } = await import("./reviewer_claims.ts");
  assertEquals(retryOutcome({ quotedSentences: 0, repairedStands: false, figuresBacked: true }), "served_backed");
  // 20 Dec, the owner's correction: when the reviewer quoted every sentence as the defect, the draft is
  // the defect and it is withheld - the backed-figures rule is for a rewrite that named no sentence.
  assertEquals(retryOutcome({ quotedSentences: 1, repairedStands: false, figuresBacked: true }), "withheld");
  assertEquals(ROUTER.includes("figuresBacked: figureRows().length > 0 && figureGuard(content, figureRows()).refused !== true"), true, "the retry no longer asks the figure guard whether the draft is backed");
  assertEquals(ROUTER.includes("reviewer_retry_served_backed"), true, "a served backed draft leaves no row");
});

Deno.test("the reviewer may not ask for a figure the evidence does not attribute to the question", () => {
  // 22 Dec: the prompt is seven numbered criteria, so the rule is asserted where it now lives - C2.
  // The measured case (2,082,176 EGP for an iPhone, read off an open-market listing) is why the rule
  // exists; it is no longer a string the prompt has to carry. Reword the rubric and this assertion
  // moves with it in the same commit.
  assertEquals(
    ROUTER.includes("A number from a listing, from a different product or from a different market is not that figure."),
    true,
    "the reviewer can still ask for a listing's number as the answer",
  );
  assertEquals(ROUTER.includes("C2 - Every figure in the answer is in the evidence"), true, "C2 is gone from the rubric");
});

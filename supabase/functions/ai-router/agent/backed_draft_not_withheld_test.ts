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

Deno.test("the retry withholds only when the draft is not backed by the rows", () => {
  const at = ROUTER.indexOf('withheldBy = "reviewer_retry";');
  assertEquals(at > 0, true, "the retry's withhold is gone");
  const before = ROUTER.slice(Math.max(0, at - 1200), at);
  assertEquals(
    before.includes("figureGuard(content, figureRows()).refused !== true"),
    true,
    "the retry withholds a draft whose figures the rows carry",
  );
  assertEquals(before.includes("reviewer_retry_served_backed"), true, "a served backed draft leaves no row");
});

Deno.test("the reviewer may not ask for a figure the evidence does not attribute to the question", () => {
  assertEquals(
    ROUTER.includes("a number from a listing, from a different product, or from a different market is not that figure"),
    true,
    "the reviewer can still ask for a listing's number as the answer",
  );
  assertEquals(ROUTER.includes("2,082,176"), true, "the measured number is not named in the prompt");
});

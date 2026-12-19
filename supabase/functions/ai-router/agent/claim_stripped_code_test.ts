// The row has to name the stage that actually withheld the answer.
//
// Measured 19 Dec 11:19Z, request 5ba2dd13: the reviewer wrote `verdict="approved"` with no feedback,
// the claim guard stripped a sentence with nothing behind it, the 54 characters that were left were
// withheld, and `suly_turn_failures` recorded `review_rejected`. The row said a model refused a draft
// it had just approved, and every count built on that row said the same.
//
// The decision is a function, so this test feeds it and reads the code back, rather than reading the
// handler's text.

import { assertEquals, assertNotEquals } from "jsr:@std/assert@1";
import { WITHHELD_CODES, withheldCode, withheldCodeFor } from "./withheld.ts";
import { FAILURE_SENTENCES } from "../../_shared/turn_failure.ts";

Deno.test("a reply the claim guard emptied is filed under its own code, not the reviewer's", () => {
  assertEquals(
    withheldCodeFor("reviewer", true),
    "claim_stripped_unrepaired",
    "the reviewer approved this draft; the claim guard emptied it, and the row must say so",
  );
  assertNotEquals(
    withheldCodeFor("reviewer", true),
    WITHHELD_CODES.reviewer,
    "filing it under the reviewer's code is the row naming a cause it did not establish",
  );
});

Deno.test("a reviewer that refused the draft keeps the reviewer's code", () => {
  assertEquals(withheldCodeFor("reviewer", false), WITHHELD_CODES.reviewer);
});

Deno.test("the other stages keep their own codes whatever the claim guard did", () => {
  for (const by of ["figure_guard", "content_guard", "reviewer_retry", "evidence_denial"] as const) {
    assertEquals(withheldCodeFor(by, false), withheldCode(by), `${by} keeps its code`);
    assertEquals(withheldCodeFor(by, true), withheldCode(by), `${by} does not borrow the claim code`);
  }
});

Deno.test("the new code has a sentence of its own, and it is not the reviewer's", () => {
  const own = FAILURE_SENTENCES["claim_stripped_unrepaired"];
  assertEquals(typeof own, "string");
  assertEquals((own ?? "").length > 20, true, "the person gets a sentence, not an empty reply");
  assertNotEquals(
    own,
    FAILURE_SENTENCES["review_rejected"],
    "two different events, two different sentences: the reviewer did not refuse this one",
  );
});

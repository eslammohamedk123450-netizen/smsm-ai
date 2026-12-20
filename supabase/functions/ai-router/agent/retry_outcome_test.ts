// A retry verdict that names no sentence of the draft has nothing to repair.
//
// Measured 20 Dec on turn 67755b00: the reviewer returned retry, the draft quoted nothing in its
// feedback, and the turn withheld 142 characters of the person's answer - a withholding on a complaint
// nobody could read. The rejected path already degrades an unquoted verdict to a repair; a retry is the
// same verdict with a different label, so it degrades the same way.

import { assertEquals } from "jsr:@std/assert@1";
import { retryOutcome } from "./reviewer_claims.ts";

Deno.test("a retry that quotes no sentence serves the draft", () => {
  assertEquals(retryOutcome({ quotedSentences: 0, repairedStands: false, figuresBacked: false }), "served_unquoted");
  assertEquals(retryOutcome({ quotedSentences: 0, repairedStands: false, figuresBacked: true }), "served_backed");
});

Deno.test("a retry that quotes a sentence removes it and serves the rest", () => {
  assertEquals(retryOutcome({ quotedSentences: 2, repairedStands: true, figuresBacked: false }), "stripped");
});

Deno.test("only a draft that was entirely the quoted sentences is withheld", () => {
  assertEquals(retryOutcome({ quotedSentences: 3, repairedStands: false, figuresBacked: false }), "withheld");
});

Deno.test("the turn records which of the four it did, and the verdict row carries the feedback it had", async () => {
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  assertEquals(source.includes("reviewer_retry_unquoted_served"), true, "an unquoted retry is not recorded as served");
  assertEquals(source.includes("const retryResult = retryOutcome({"), true, "the retry branch does not read the one helper");
  // The row used to record reviewFeedback.length before that variable was assigned, so a first review
  // always wrote 0 and the 20 Dec investigation read it as "no defect named".
  assertEquals(source.includes("feedback_chars: typeof parsed.feedback === \"string\" ? parsed.feedback.length : 0"), true, "the verdict row records the previous feedback's length");
});

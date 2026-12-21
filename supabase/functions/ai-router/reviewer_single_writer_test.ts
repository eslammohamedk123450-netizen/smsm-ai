/**
 * One writer per reply.
 *
 * The review block used to run a second writer: the reviewer read the draft, and a summarizer model
 * rewrote the answer from its feedback (`reviewer_revision`, index.ts). Measured on v533: four model
 * calls for one turn - the draft, the planner, the reviewer, and the revision - and the revision was a
 * full second pass on top of the draft, so the turn took twice as long to produce one answer written
 * twice. That is the two-builders disease on the text a person reads.
 *
 * What the revision was protecting is still here, and it is asserted here so the deletion cannot
 * quietly take the protection with it:
 *
 *   1. a reply that claims work it did not do loses the sentence (`stripUnrunActionClaim`);
 *   2. the turn still records that it needed work and no tool ran (`no_tool_ran`);
 *   3. the reviewer still reads the draft and still writes its verdict row;
 *   4. a rejection no longer replaces the answer with the withheld sentence - with no second writer
 *      there is nothing to fix it, and a reader deciding the person gets no answer is the same
 *      disease wearing the guard's coat.
 */
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { stripUnrunActionClaim } from "../_shared/action_claims.ts";

const ROUTER = await Deno.readTextFile(new URL("./index.ts", import.meta.url));

/** The review block: from the review loop to the row that records its verdict. */
function reviewBlock(): string {
  const at = ROUTER.indexOf("for (let reviewAttempt = 0; reviewAttempt < 2; reviewAttempt += 1) {");
  if (at < 0) throw new Error("the review loop is gone");
  const end = ROUTER.indexOf("const reviewerCandidatesAvailable", at);
  if (end < 0) throw new Error("the review block has no end");
  return ROUTER.slice(at, end);
}

Deno.test("the review makes one model call, not two", () => {
  const block = reviewBlock();
  const calls = block.split("collectStep(").length - 1;
  assertEquals(calls, 1, `the review block makes ${calls} model calls; the reviewer's is one and a revision is a second writer`);
  assertEquals(block.includes("revisionMessages"), false, "the revision messages are back");
  assertEquals(block.includes("Revise the draft answer"), false, "a second writer is asked to rewrite the reply again");
});

Deno.test("the revision stage row is gone, so nothing can report a reply written twice", () => {
  assertEquals(ROUTER.includes('recordAnswerGate("reviewer_revision"'), false, "the reviewer_revision stage row is back");
  assertEquals(ROUTER.includes('recordAnswerGate("reviewer_revision_refused_new_claim"'), false, "the revision's claim gate is back");
});

Deno.test("a quoted rejection withholds, an unquoted one degrades to a repair", () => {
  // The old name here was «a rejection is a row, not the withheld sentence», and it stopped being true
  // on 18 Dec: a rejection that quotes the sentence it refused is about content, and the reply is not
  // served as written. A rejection that quotes nothing is the one that costs a sentence instead.
  const at = ROUTER.indexOf('if (reviewVerdict === "rejected") {');
  if (at < 0) throw new Error("the rejection row is gone");
  // 2000, not 1400: the rejection block gained the third stage name (a reply that left part of the
  // request unanswered), and a slice shorter than the block reads as a missing line.
  const block = ROUTER.slice(at, at + 2000);
  // 21 Dec: a reply that answered part of the request is withheld under its own stage name, so the
  // rejection block names both shapes it can take instead of one.
  assertEquals(block.includes("withheldBy = claimsEmptiedTheReply"), true, "a quoted rejection no longer withholds the reply");
  assertEquals(block.includes('incompleteAnswerCode(missingItemsThisTurn) ? "incomplete" : "reviewer"'), true, "the reviewer's own code is the only one the rejection block can file");
  assertEquals(block.includes("withheldText(content, latestUserMessage)"), true, "the withheld reply is not chosen for the draft it replaces");
  assertEquals(block.includes("content = WITHHELD_LINES[0]"), false, "the one prepared withheld line is back on the rejection path");
  assertEquals(block.includes("content = WITHHELD_TEXT"), false, "the old withheld sentence is back on the rejection path");
  assertEquals(block.includes("recordTurnFailure"), true, "a rejected draft is no longer recorded");
  // The unquoted case is handled where the verdict is read, not here.
  assertEquals(ROUTER.includes("reviewer_rejection_unquoted"), true, "an unquoted rejection is not degraded");
});

Deno.test("the turn still says no tool ran, and the claim is still removed", () => {
  assertEquals(ROUTER.includes('agentFailureReason = agentFailureReason ?? "no_tool_ran"'), true, "the no_tool_ran row is gone");
  // The claim guard still runs on both doors, and it is the same function.
  const calls = ROUTER.split("stripUnrunActionClaim(content)").length - 1;
  assertEquals(calls, 2, `stripUnrunActionClaim runs on ${calls} doors, expected 2`);
  // And it is the guard that finds the claim, not a sentence served in its place: the reply is the
  // draft minus the claiming sentence. The vocabulary that decides a claim is the guard's own, and
  // its suite is the place that pins it; what is pinned here is that the doors still call it.
  assertEquals(typeof stripUnrunActionClaim, "function");
});

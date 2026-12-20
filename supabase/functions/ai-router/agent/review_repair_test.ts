// supabase/functions/ai-router/agent/review_repair_test.ts
//
// The repair step is allowed once, and only when it can finish. These are the two numbers that decide
// it, checked at their edges: the live failure on 20 Dec was not a missing repair, it was a turn that
// ended with the reviewer's request unexecuted.

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { repairedAnswerMayBeServed, REVIEW_REPAIR_MAX_CORRECTIONS, REVIEW_REPAIR_MIN_MS, reviewRepairIsWorthATry } from "./review_repair.ts";

Deno.test("a turn with no room left does not start a repair it cannot finish", () => {
  assertEquals(reviewRepairIsWorthATry({ remainingMs: REVIEW_REPAIR_MIN_MS - 1, correctionsUsed: 0 }), false);
  assertEquals(reviewRepairIsWorthATry({ remainingMs: REVIEW_REPAIR_MIN_MS, correctionsUsed: 0 }), true);
  assertEquals(reviewRepairIsWorthATry({ remainingMs: 0, correctionsUsed: 0 }), false);
  assertEquals(reviewRepairIsWorthATry({ remainingMs: Number.NaN, correctionsUsed: 0 }), false);
});

Deno.test("the repair is spent once, not on every correction the turn already made", () => {
  assertEquals(reviewRepairIsWorthATry({ remainingMs: 30_000, correctionsUsed: REVIEW_REPAIR_MAX_CORRECTIONS - 1 }), true);
  assertEquals(reviewRepairIsWorthATry({ remainingMs: 30_000, correctionsUsed: REVIEW_REPAIR_MAX_CORRECTIONS }), false);
  assertEquals(reviewRepairIsWorthATry({ remainingMs: 30_000, correctionsUsed: 9 }), false);
});

Deno.test("a repaired answer carrying a figure the turn cannot back is withheld, not served", () => {
  // The reviewer's finding on v623: `figure_guard` ran on the first draft only, and the repair
  // replaced the text afterwards.
  const good = { answer: "الرد المقترح: تمام، الصيانة الخميس.", deniesHeldEvidence: false, figureRefused: false };
  assertEquals(repairedAnswerMayBeServed(good), true);
  assertEquals(repairedAnswerMayBeServed({ ...good, figureRefused: true }), false);
  assertEquals(repairedAnswerMayBeServed({ ...good, deniesHeldEvidence: true }), false);
  assertEquals(repairedAnswerMayBeServed({ ...good, answer: "   " }), false);
});

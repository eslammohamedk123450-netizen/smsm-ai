// supabase/functions/ai-router/agent/withheld_test.ts
//
// The live turn that named this: the reviewer rejected the 1 EGP draft and named the correct figure in
// its feedback, the loop ended the turn instead of spending the revision it already owns, and the person
// read a sentence about service pressure for a turn where nothing was under pressure.

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { deniesHeldEvidence, reviewRecord, reviewSkipReason, shouldReviseAfterReview, turnStatusFields, WITHHELD_CODES, WITHHELD_TEXT } from "./withheld.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

Deno.test("a rejection that came with the reviewer's sentence spends the one revision", () => {
  check(
    shouldReviseAfterReview({ verdict: "rejected", revisionUnspent: true, feedback: "الدولار 54.05 مش 1 جنيه" }),
    "a rejection with the fix written in it ended the turn",
  );
  check(
    shouldReviseAfterReview({ verdict: "retry", revisionUnspent: true, feedback: "اذكر تاريخ المصدر" }),
    "a retry stopped asking for its revision",
  );
});

Deno.test("a spent revision, or a rejection with nothing named, stays final", () => {
  check(
    !shouldReviseAfterReview({ verdict: "rejected", revisionUnspent: false, feedback: "الدولار 54.05 مش 1 جنيه" }),
    "a second revision was offered on the same turn",
  );
  check(
    !shouldReviseAfterReview({ verdict: "rejected", revisionUnspent: true, feedback: "   " }),
    "an unexplained rejection was turned into a rewrite",
  );
  check(
    !shouldReviseAfterReview({ verdict: "approved", revisionUnspent: true, feedback: "تمام" }),
    "an approved answer was rewritten",
  );
});

Deno.test("a withheld answer carries a reason code and the stage that withheld it", () => {
  const byReviewer = turnStatusFields({ withheldBy: "reviewer", loopStatus: "completed", cancelled: false, failureReason: null });
  const byGuard = turnStatusFields({ withheldBy: "figure_guard", loopStatus: "completed", cancelled: false, failureReason: null });
  check(byReviewer.agent_failure_reason === WITHHELD_CODES.reviewer, `wrong reason: ${byReviewer.agent_failure_reason}`);
  check(byGuard.agent_failure_reason === WITHHELD_CODES.figure_guard, `wrong reason: ${byGuard.agent_failure_reason}`);
  check(byReviewer.withheld_by === "reviewer" && byGuard.withheld_by === "figure_guard", "the diagnostic lost which stage withheld it");
  // Two codes, because the log's cause has to be true; the sentence is chosen from the code elsewhere.
  // Compared as strings: both sides are literal types, so TypeScript knows the comparison is always
  // true and flags it as unintentional - which also means the check could never fail on a change.
  check(
    String(WITHHELD_CODES.reviewer) !== String(WITHHELD_CODES.figure_guard),
    "the two stages share a code the log cannot tell apart",
  );
  // A withheld answer is not a completed turn showing a refusal: both fields say failed, with a reason.
  check(byReviewer.agent_status === "failed" && byGuard.agent_status === "failed", "a withheld answer was reported as completed");
});

Deno.test("a turn that delivered keeps its own status and its own reason", () => {
  const delivered = turnStatusFields({ withheldBy: null, loopStatus: "completed", cancelled: false, failureReason: null });
  check(delivered.agent_status === "completed", `a delivered turn was not completed: ${delivered.agent_status}`);
  check(delivered.agent_failure_reason === null, "a delivered turn carried a failure reason");
  check(delivered.withheld_by === null, "a delivered turn carried a withhold");
  const loopFailed = turnStatusFields({ withheldBy: null, loopStatus: "failed", cancelled: false, failureReason: "no_tool_ran" });
  check(loopFailed.agent_failure_reason === "no_tool_ran", "the loop's own failure reason was overwritten");
  const cancelled = turnStatusFields({ withheldBy: null, loopStatus: "completed", cancelled: true, failureReason: null });
  check(cancelled.agent_status === "cancelled", "a cancelled turn was reported as something else");
});

Deno.test("no reviewer means no approved row, and the person is told it went unreviewed", () => {
  const reviewed = reviewRecord({ reviewerAnswered: true });
  check(reviewed.recordReview && reviewed.taskStatus === "completed" && !reviewed.unreviewed, "a real review was not recorded");
  // The freshness gate can approve the answer without any reviewer model. That path used to leave an
  // approved row in the database while the answer said it had not been reviewed.
  const gate = reviewRecord({ reviewerAnswered: false });
  check(!gate.recordReview, "an approval nobody gave was written to the review table");
  check(gate.unreviewed, "the answer would claim it was reviewed");
  check(gate.taskStatus === "failed", "the review stage was recorded as completed without a reviewer");
});

Deno.test("the withheld sentence is not the pressure sentence, and names nothing about what broke", () => {
  // The live turn ended on "في ضغط على الخدمة دلوقتي" for a turn where the reviewer worked, the model
  // answered twice and nothing was under pressure. The person was told the wrong cause and invited to
  // retry into the same refusal.
  check(!WITHHELD_TEXT.includes("ضغط"), "the withheld sentence talks about service pressure");
  check(!/[0-9]/.test(WITHHELD_TEXT), "the sentence carries a number");
  for (const word of ["rate", "limit", "quota", "timeout", "token", "model", "provider", "planner", "error", "code"]) {
    check(!WITHHELD_TEXT.toLowerCase().includes(word), `the sentence names ${word}`);
  }
  for (const word of ["دقيقة", "ثانية", "ساعة", "هصلح", "هيتصلح", "النت", "اتصالك", "الإنترنت", "شبكتك"]) {
    check(!WITHHELD_TEXT.includes(word), `the sentence promises or blames: ${word}`);
  }
  check(WITHHELD_TEXT.length > 10 && WITHHELD_TEXT.length < 90, "the sentence is the wrong size for a chat bubble");
  // It says the loop had an answer and did not send it, which is true for both stages.
  check(WITHHELD_TEXT.includes("مش هبعتلك"), "the sentence does not say the answer was withheld");
});

Deno.test("no reviewer to call is its own reason, separate from a reviewer that answered nothing", () => {
  const none = reviewRecord({ reviewerAnswered: false, candidatesAvailable: 0 });
  const answered = reviewRecord({ reviewerAnswered: false, candidatesAvailable: 3 });
  check(none.reason === "reviewer_unavailable", `an empty pool reported ${String(none.reason)}`);
  check(answered.reason === "reviewer_no_verdict", `a pool that answered nothing reported ${String(answered.reason)}`);
  // Both still write no row and mark the stage failed: the reason is the diagnosis, not the decision.
  check(!none.recordReview && !answered.recordReview, "an approval nobody gave was written");
  check(none.taskStatus === "failed" && answered.taskStatus === "failed", "the review stage was recorded as completed");
  check(reviewRecord({ reviewerAnswered: true, candidatesAvailable: 2 }).reason === null, "a real review carried a reason");
});

Deno.test("a pool that answered in prose is recorded apart from a pool that was never asked", () => {
  const prose = reviewRecord({ reviewerAnswered: false, candidatesAvailable: 3, invalidVerdicts: 2 });
  check(prose.reason === "reviewer_invalid_verdict", `prose replies reported ${String(prose.reason)}`);
  check(prose.unreviewed, "a turn with no usable verdict is still unreviewed");
  const empty = reviewRecord({ reviewerAnswered: false, candidatesAvailable: 0, invalidVerdicts: 0 });
  check(empty.reason === "reviewer_unavailable", `an empty pool reported ${String(empty.reason)}`);
  const silent = reviewRecord({ reviewerAnswered: false, candidatesAvailable: 2, invalidVerdicts: 0 });
  check(silent.reason === "reviewer_no_verdict", `a silent pool reported ${String(silent.reason)}`);
});

Deno.test("an answer that denies data the tool returned is caught", () => {
  const denied = "ما أقدرش أشوف الخزنة بتاعتك عشان ما عنديش وصول لبياناتك الشخصية أو حساباتك.";
  const vault = [{ tool: "vault.list", result: "الخزنة فيها 35 سر:\n- مفتاح بوابة الموديل: مسموح استخدامه في read" }];
  check(deniesHeldEvidence(denied, vault), "the sentence that reached the person was not caught");
  check(!deniesHeldEvidence(denied, []), "a turn with no tool result has nothing to contradict");
  check(!deniesHeldEvidence("الخزنة فيها 35 سر، وأولهم مفتاح بوابة الموديل.", vault), "a real answer was flagged");
});

Deno.test("a denial of something the tool did not return is a true sentence and is served", () => {
  const vault = [{ tool: "vault.list", result: "الخزنة فيها 35 سر:\n- مفتاح بوابة الموديل: مسموح استخدامه في read" }];
  const trueDenial = "ما عنديش وصول للتقويم بتاعك، فمش شايف مواعيدك النهاردة.";
  check(!deniesHeldEvidence(trueDenial, vault), "a true denial of the calendar was flagged by a vault result");
  const mail = [{ tool: "gmail.search", result: "inbox: 3 messages from the bank" }];
  check(deniesHeldEvidence("ما عنديش وصول للإيميل بتاعك.", mail), "a denial of mail against a mail result was missed");
});

// 14 Dec, a live turn: one reviewer candidate, zero attempts, reason reviewer_no_verdict. The reviewer
// had not been asked - the turn chose to skip it because the answer was built from the connector's
// rows - and the table recorded that decision as a silent reviewer, which failed the turn on its own.
// These two cases must never be confusable again, so this one test runs both paths and asserts the
// rows differ in both fields, not merely that the new reason exists.
Deno.test("a skipped review and a silent reviewer are different rows in both fields", () => {
  const skipped = reviewRecord({ reviewerAnswered: false, candidatesAvailable: 1, invalidVerdicts: 0, skippedBecause: "answer_is_rows" });
  const silent = reviewRecord({ reviewerAnswered: false, candidatesAvailable: 1, invalidVerdicts: 0 });

  assertEquals(skipped.reason, "review_skipped_answer_is_rows");
  assertEquals(silent.reason, "reviewer_no_verdict");
  assertEquals(skipped.taskStatus, "completed");
  assertEquals(silent.taskStatus, "failed");

  // Different in both fields, which is the whole point: a later reader of the table can tell a
  // decision from a defect without reading the code that wrote the row.
  assertEquals(skipped.reason === silent.reason, false);
  assertEquals(skipped.taskStatus === silent.taskStatus, false);

  // And both are still unreviewed, so the person is told the answer was not checked. A skip must
  // never quietly become a review.
  assertEquals(skipped.unreviewed, true);
  assertEquals(silent.unreviewed, true);
  assertEquals(skipped.recordReview, false);
  assertEquals(silent.recordReview, false);

  // A skipped turn never claims a candidate was unavailable, whatever the pool held.
  assertEquals(reviewRecord({ reviewerAnswered: false, candidatesAvailable: 0, skippedBecause: "answer_is_rows" }).reason, "review_skipped_answer_is_rows");
  // The two skips are not one reason: a freshness retry and an answer built from the rows are
  // different decisions, and a later reader of the table must not have to guess which one it was.
  const freshness = reviewRecord({ reviewerAnswered: false, candidatesAvailable: 1, skippedBecause: "freshness_retry" });
  assertEquals(freshness.reason, "review_skipped_freshness_retry");
  assertEquals(freshness.taskStatus, "completed");
  assertEquals(freshness.unreviewed, true);
});

// The interaction that cannot be seen from this file alone: another lane's patch lets a failed turn
// keep its composed read. If the skip did not look at the loop's status, that turn would take the
// skip branch and write a completed label on a failure - the exact bug this area exists to prevent.
Deno.test("a failed turn never takes the review skip, and its row says failed", () => {
  const base = { answerIsTheRows: true, freshnessPreRetry: false };

  // A completed turn with a completed connector read: the skip is a decision, and it is named.
  assertEquals(reviewSkipReason({ ...base, loopStatus: "completed" }), "answer_is_rows");

  // The same turn, failed: no skip, whatever the read did. The reviewer is asked, and if it answers
  // nothing the row is reviewer_no_verdict with a failed status - never a completed skip.
  assertEquals(reviewSkipReason({ ...base, loopStatus: "failed" }), null);
  const failed = reviewRecord({
    reviewerAnswered: false,
    candidatesAvailable: 1,
    invalidVerdicts: 0,
    skippedBecause: reviewSkipReason({ ...base, loopStatus: "failed" }),
  });
  assertEquals(failed.reason, "reviewer_no_verdict");
  assertEquals(failed.taskStatus, "failed");
  assertEquals(failed.unreviewed, true);

  // A freshness retry is skipped only on a turn that did not fail, for the same reason.
  assertEquals(reviewSkipReason({ loopStatus: "completed", answerIsTheRows: false, freshnessPreRetry: true }), "freshness_retry");
  assertEquals(reviewSkipReason({ loopStatus: "failed", answerIsTheRows: false, freshnessPreRetry: true }), null);

  // And a plain completed turn with no skip available still asks the reviewer.
  assertEquals(reviewSkipReason({ loopStatus: "completed", answerIsTheRows: false, freshnessPreRetry: false }), null);
});

Deno.test("an answer may not deny an account a tool in the same turn already read", () => {
  // The 04:42:38 row, verbatim: capability.open completed, calendar.list_events completed, and the
  // reply said the calendar was not connected and offered a connect link.
  const reply = "ما قدرتش أشوف مواعيد بكره — حساب جوجل كالندر مش مربوط لسه. اربطه من صفحة الربط، وبعدها ارجع لي وأعرضلك مواعيد بكره كلها.";
  const calendarResult = "أحداث بكره: 10:00 اجتماع، 14:30 مكالمة.";
  check(deniesHeldEvidence(reply, [{ tool: "calendar.list_events", result: calendarResult }]), "the connected calendar was denied after it was read");
  check(!deniesHeldEvidence(reply, []), "with no tool result the same sentence is not a contradiction");
  check(!deniesHeldEvidence(reply, [{ tool: "vault.list", result: "3 secrets" }]), "a different tool does not cover the calendar");
  check(!deniesHeldEvidence("مواعيد بكره: 10:00 اجتماع و14:30 مكالمة.", [{ tool: "calendar.list_events", result: calendarResult }]), "a faithful answer is served");
});

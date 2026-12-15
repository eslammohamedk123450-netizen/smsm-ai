// supabase/functions/ai-router/agent/review_test.ts
//
// The review stage: judging the answer against what good looks like for this request, without
// touching a fact and without spending the turn.

import { parseReview, problemsLine, reviewVerdict, REVIEW_LIMITS } from "./review.ts";
import type { LedgerEntry } from "./staged_loop.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const ok = (action: string): LedgerEntry => ({
  step: 0,
  action,
  status: "observed",
  evidence: ["content"],
  words: `${action} رجعت نتيجة`,
  files: [],
  refs: [],
  ms: 10,
});
const bad = (action: string, words: string): LedgerEntry => ({
  step: 0,
  action,
  status: "failed",
  evidence: [],
  words,
  files: [],
  refs: [],
  ms: 10,
});

Deno.test("an answer that meets what good looks like passes", () => {
  const verdict = reviewVerdict({
    answer: "الموقع جاهز وبيفتح على الدومين.",
    ledger: [ok("design.website")],
    done: ["الموقع بيفتح", "النصوص مكتوبة"],
    judged: { verdict: "pass", problems: [] },
  });
  check(verdict.verdict === "pass", `a good answer was sent back (${verdict.verdict})`);
});

Deno.test("a revise that names no problem is a pass, not an objection", () => {
  const verdict = reviewVerdict({
    answer: "تم تجهيز الملف.",
    ledger: [ok("document.word")],
    done: ["الملف جاهز"],
    judged: { verdict: "revise", problems: [] },
  });
  check(verdict.verdict === "pass", "an unexplained objection stopped the answer");
});

Deno.test("a revise that names a problem sends it back with that problem", () => {
  const verdict = reviewVerdict({
    answer: "الملف جاهز.",
    ledger: [ok("document.word")],
    done: ["الملف فيه الجدول"],
    judged: { verdict: "revise", problems: ["الجدول مش موجود في الملف"] },
  });
  check(verdict.verdict === "revise", `the problem was ignored (${verdict.verdict})`);
  if (verdict.verdict === "revise") check(verdict.problems[0].text.includes("الجدول"), "the problem text was lost");
});

Deno.test("with nothing written about what good looks like, review cannot judge quality", () => {
  const verdict = reviewVerdict({
    answer: "الملف جاهز.",
    ledger: [ok("document.word")],
    done: [],
    judged: { verdict: "revise", problems: ["مش عاجبني"] },
  });
  check(verdict.verdict === "pass", "review invented a standard that was never written down");
});

Deno.test("a failure the answer leaves out is always a revise, whatever the model says", () => {
  const verdict = reviewVerdict({
    answer: "كل حاجة تمام.",
    ledger: [ok("writing.proofread"), bad("design.website", "الموقع ما اتبناش")],
    done: ["الموقع بيفتح"],
    judged: { verdict: "pass", problems: [] },
  });
  check(verdict.verdict === "revise", `a hidden failure passed review (${verdict.verdict})`);
  if (verdict.verdict === "revise") {
    check(verdict.problems.some((problem) => problem.kind === "missing_failure"), "the problem is not marked as a hidden failure");
  }
});

Deno.test("an empty answer never passes", () => {
  const verdict = reviewVerdict({ answer: "   ", ledger: [ok("writing.proofread")], done: [], judged: null });
  check(verdict.verdict === "revise", "an empty answer passed review");
});

Deno.test("one revision, then the answer ships", () => {
  const verdict = reviewVerdict({
    answer: "الملف جاهز.",
    ledger: [ok("document.word")],
    done: ["الملف فيه الجدول"],
    judged: { verdict: "revise", problems: ["الجدول مش موجود"] },
    revisionsUsed: REVIEW_LIMITS.revisions,
  });
  check(verdict.verdict === "pass", "review kept rewriting after its one revision");
});

Deno.test("what the agent cannot fix by writing better is blocked, not revised", () => {
  const verdict = reviewVerdict({
    answer: "مش قادر أوصل لجيميل.",
    ledger: [bad("gmail.search", "الحساب مش موصول")],
    done: ["الإيميلات متلخّصة"],
    judged: { verdict: "pass", problems: [] },
    blocked: true,
  });
  check(verdict.verdict === "blocked", `a blocked turn was sent back for a rewrite (${verdict.verdict})`);
});

Deno.test("a review the model wrote badly is a failure, not a pass", () => {
  check(parseReview("not json") === null, "garbage was accepted as a review");
  check(parseReview('{"verdict":"maybe"}') === null, "an unknown verdict was accepted");
  const parsed = parseReview('{"verdict":"revise","problems":["أ","ب"]}');
  check(parsed?.verdict === "revise" && parsed.problems.length === 2, "a real review was not read");
});

Deno.test("the problems read as a list the rewrite can follow", () => {
  const line = problemsLine([{ kind: "unmet", text: "الجدول مش موجود" }, { kind: "empty", text: "الرد فاضي" }]);
  check(line.split("\n").length === 2, "the problems are not one per line");
  check(line.includes("الجدول"), "a problem was dropped");
});

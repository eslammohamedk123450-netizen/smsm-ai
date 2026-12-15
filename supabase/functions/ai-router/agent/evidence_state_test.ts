import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  boundedReviewerEvidence,
  boundEvidenceResult,
  EVIDENCE_CHAR_LIMIT,
  EVIDENCE_TRUNCATED_NOTE,
  EVIDENCE_UNREADABLE_NOTE,
  evidenceIssues,
  honestyNotes,
  REVIEWER_EVIDENCE_CUT_NOTE,
  REVIEWER_EVIDENCE_LIMIT,
  REVIEW_UNAVAILABLE_NOTE,
} from "./evidence_state.ts";

Deno.test("a result that does not fit is stored as a parseable envelope, not a sliced string", () => {
  const big = JSON.stringify({ data: { results: Array.from({ length: 200 }, (_, index) => ({ title: `خبر ${index}` })) } });
  const bounded = boundEvidenceResult("web.search", big, EVIDENCE_CHAR_LIMIT - 1000);
  assertEquals(bounded.truncated, true);
  if (!bounded.entry) throw new Error("the entry must still be carried");
  // A sliced JSON string parses as nothing, and the reader then reports no evidence at all.
  const parsed = JSON.parse(bounded.entry.result) as Record<string, unknown>;
  assertEquals(parsed.truncated, true);
  assertEquals(parsed.tool, "web.search");
  assertEquals(parsed.original_characters, big.length);
  if (typeof parsed.excerpt !== "string" || parsed.excerpt.length === 0) throw new Error("the readable part must be kept");
});

Deno.test("a result that fits is carried unchanged and not called truncated", () => {
  const small = JSON.stringify({ data: { results: [{ title: "خبر" }] } });
  const bounded = boundEvidenceResult("web.search", small, 0);
  assertEquals(bounded.truncated, false);
  assertEquals(bounded.entry?.result, small);
});

Deno.test("no room left drops the result and records the cut instead of dropping it silently", () => {
  const bounded = boundEvidenceResult("web.search", "{}", EVIDENCE_CHAR_LIMIT);
  assertEquals(bounded.entry, null);
  assertEquals(bounded.truncated, true);
});

Deno.test("a result that is not JSON is reported unreadable, not empty", () => {
  const issues = evidenceIssues([{ tool: "connected_app.read", result: "Error: upstream 502" }]);
  assertEquals(issues.unreadable, ["connected_app.read"]);
  assertEquals(issues.truncated, []);
});

Deno.test("a truncated envelope is reported as truncated, not as a source", () => {
  const issues = evidenceIssues([{ tool: "web.search", result: JSON.stringify({ truncated: true, tool: "web.search", excerpt: "…" }) }]);
  assertEquals(issues.truncated, ["web.search"]);
  assertEquals(issues.unreadable, []);
});

Deno.test("each gap brings exactly one plain sentence, and no gap brings none", () => {
  assertEquals(honestyNotes({}), []);
  // 15 Dec, the owner's decision: no note. The answer ships as her answer and the unreviewed fact
  // lives in the turn record (`review_unavailable`), not in a paragraph about our process.
  assertEquals(honestyNotes({ reviewUnavailable: true }), []);
  assertEquals(honestyNotes({ entries: [{ tool: "web.search", result: "not json" }] }), [EVIDENCE_UNREADABLE_NOTE]);
  assertEquals(honestyNotes({ truncated: true }), [EVIDENCE_TRUNCATED_NOTE]);
  // The unreviewed flag adds nothing to the text, so only the truncation note comes out.
  assertEquals(honestyNotes({ reviewUnavailable: true, truncated: true }), [EVIDENCE_TRUNCATED_NOTE]);
});

// The reviewer half of row 31. The reviewer judges whether the answer is faithful to the evidence, so
// a block cut at 16 000 characters with nothing saying so lets it approve an answer while looking at
// part of the record. Same defect class as a reviewer praising an answer for printing addresses: a
// judge that cannot see what it is judging.
Deno.test("the reviewer is told when its evidence was cut, and told nothing when it was not", () => {
  const small = [{ tool: "search", result: "{\"ok\":true}" }];
  const whole = boundedReviewerEvidence(small);
  assertEquals(whole.truncated, false);
  assertEquals(whole.text, JSON.stringify(small));
  assertEquals(whole.text.includes(REVIEWER_EVIDENCE_CUT_NOTE), false);

  const big = [{ tool: "search", result: JSON.stringify({ blob: "x".repeat(40000) }) }];
  const cut = boundedReviewerEvidence(big);
  assertEquals(cut.truncated, true);
  assertEquals(cut.text.endsWith(REVIEWER_EVIDENCE_CUT_NOTE), true);
  assertEquals(cut.text.length <= REVIEWER_EVIDENCE_LIMIT, true);
});

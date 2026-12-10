import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  boundEvidenceResult,
  EVIDENCE_CHAR_LIMIT,
  EVIDENCE_TRUNCATED_NOTE,
  EVIDENCE_UNREADABLE_NOTE,
  evidenceIssues,
  honestyNotes,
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
  assertEquals(honestyNotes({ reviewUnavailable: true }), [REVIEW_UNAVAILABLE_NOTE]);
  assertEquals(honestyNotes({ entries: [{ tool: "web.search", result: "not json" }] }), [EVIDENCE_UNREADABLE_NOTE]);
  assertEquals(honestyNotes({ truncated: true }), [EVIDENCE_TRUNCATED_NOTE]);
  assertEquals(honestyNotes({ reviewUnavailable: true, truncated: true }).length, 2);
});

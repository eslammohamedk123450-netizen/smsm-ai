import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  boundedReviewerEvidence,
  boundEvidenceResult,
  cutResultNoteForPlanner,
  EVIDENCE_CHAR_LIMIT,
  EVIDENCE_CUT_PROMPT,
  evidenceIssues,
  evidenceRecord,
  honestyNotes,
  REVIEWER_EVIDENCE_CUT_NOTE,
  REVIEWER_EVIDENCE_LIMIT,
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

Deno.test("the reply carries the review sentence and nothing else", () => {
  assertEquals(honestyNotes({}), []);
  // 15 Dec, the owner's decision: no note. The answer ships as her answer and the unreviewed fact
  // lives in the turn record (`review_unavailable`), not in a paragraph about our process.
  assertEquals(honestyNotes({ reviewUnavailable: true }), []);
  // The same rule for an entry the reader cannot parse: ours to fix at the record, not his to read.
  assertEquals(honestyNotes({ entries: [{ tool: "web.search", result: "not json" }] }), []);
  // And for a cut result: the mark travels in the record and the instruction in the prompt.
  assertEquals(honestyNotes({ truncated: true }), []);
  assertEquals(honestyNotes({ reviewUnavailable: true, truncated: true }), []);
});

Deno.test("a cut result stays a fact: marked in the record, instructed in the prompt, absent from the reply", () => {
  const big = JSON.stringify({ data: { results: Array.from({ length: 400 }, (_, index) => ({ title: `خبر ${index}` })) } });
  const bounded = boundEvidenceResult("web.search", big, 0, 4000);
  assertEquals(bounded.truncated, true);
  if (!bounded.entry) throw new Error("a cut result must still be carried");
  // The record says so, in a shape the reader can parse.
  const parsed = JSON.parse(bounded.entry.result) as { truncated?: boolean };
  assertEquals(parsed.truncated, true);
  // The reply does not.
  assertEquals(honestyNotes({}), []);
  // The prompt does, every step, because the two budgets differ and a cut in one is not a cut in the other.
  assertEquals(cutResultNoteForPlanner(false), []);
  assertEquals(cutResultNoteForPlanner(true), [EVIDENCE_CUT_PROMPT]);
  assertEquals(EVIDENCE_CUT_PROMPT.includes("truncated"), true);
  // It is an instruction to the model, in the model's language, and it never tells her to talk about it.
  assertEquals(/[\u0600-\u06FF]/u.test(EVIDENCE_CUT_PROMPT), false);
  assertEquals(EVIDENCE_CUT_PROMPT.includes("Never mention the cut itself"), true);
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

// ---------------------------------------------------------------------------------------------
// A read that landed leaves a record.
//
// On 15 Dec six skills answered in a sentence with no handle in it, the sentence was stored as the
// evidence entry, `evidenceIssues` could not parse it as an object, and each of those answers was told
// «خطوة القراءة اشتغلت فعلًا، بس نتيجتها ما وصلتش ليّ» - after a read that had worked. The shape of the
// record is what keeps that from coming back, so it is pinned here for every result shape a skill
// returns, not for the six sentences that happened to fail.
// ---------------------------------------------------------------------------------------------

Deno.test("a completed skill read always leaves a record the evidence reader can read", () => {
  const results: unknown[] = [
    // The six that failed: a sentence, and data with no handle in it.
    { ok: true, text: "مفيش أهداف مسجّلة عندك لسه.", data: { goals: [] } },
    { ok: true, text: "دخل من لينكك ٣ واحد.", data: { invite: { code: "abc", joins: 3 } } },
    { ok: true, text: "شركتك فيها ٤ أقسام.", data: {} },
    { ok: true, text: "عندك ٧ مواعيد بكرة.", data: { time_min: "2026-12-15T00:00:00Z", time_max: "2026-12-16T00:00:00Z", events: [{ id: "e1" }] } },
    { ok: true, text: "مساهماتك: ٢.", data: { contributions: [{ id: "c1" }] } },
    { ok: true, text: "الدرس الأول بيشرح كذا.", data: { lesson: 1, questions: [] } },
    // A refusal, a handle, a result with no sentence, and the shapes a tool should never return.
    { ok: false, text: "مقدرتش أقرأ دلوقتي.", refused: "unavailable" },
    { ok: true, text: "عملت الميعاد.", data: { event_id: "evt_1" } },
    { ok: true, data: { records: [1, 2] } },
    "a bare sentence",
    ["a", "list"],
    null,
    undefined,
  ];
  for (const result of results) {
    const entry = { tool: "goals.list", result: evidenceRecord(result) };
    assertEquals(evidenceIssues([entry]).unreadable, [], `unreadable evidence for ${JSON.stringify(result)}`);
    assertEquals(honestyNotes({ entries: [entry] }), [], `a note for ${JSON.stringify(result)}`);
    const spoken = (result as { text?: string } | null)?.text;
    if (typeof spoken === "string") {
      const parsed = JSON.parse(entry.result) as { text?: string };
      assertEquals(parsed.text, spoken.trim());
    }
  }
});

Deno.test("the handle the next step needs still travels, and a field that reads as a verdict does not", () => {
  const parsed = JSON.parse(evidenceRecord({
    ok: true,
    text: "الميعاد اتعمل.",
    data: { event_id: "evt_1", permissions: { push: false, admin: false }, nested: { a: 1 } },
  })) as { text: string; handles?: Record<string, string> };
  assertEquals(parsed.handles, { event_id: "evt_1" });
  const asText = JSON.stringify(parsed);
  assertEquals(asText.includes("permissions"), false, asText);
  assertEquals(asText.includes("admin"), false, asText);
});

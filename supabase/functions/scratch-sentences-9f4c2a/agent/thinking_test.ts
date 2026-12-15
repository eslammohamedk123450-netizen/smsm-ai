// supabase/functions/ai-router/agent/thinking_test.ts
//
// The thinking stage, and the rule that matters more than the thinking: when to stop and act.

import { decideFromNote, noteSummary, parseNote, THINKING_LIMITS, type WorkingNote } from "./thinking.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const note = (gaps: WorkingNote["gaps"]): WorkingNote => ({ known: ["المستخدم عايز موقع"], gaps, approach: "أبني الصفحة الأول", done: ["الموقع بيفتح"] });

Deno.test("a gap a read can close is probed before anything else", () => {
  const decision = decideFromNote(note([{ gap: "مين الدومين", kind: "read", probe: "web.search" }]));
  check(decision.decision === "probe", `expected a probe, got ${decision.decision}`);
  if (decision.decision === "probe") check(decision.probes[0] === "web.search", "the probe does not name the lookup");
});

Deno.test("a gap only he can close is asked once, never guessed", () => {
  const decision = decideFromNote(note([{ gap: "اسم البراند", kind: "user" }]));
  check(decision.decision === "ask", `expected a question, got ${decision.decision}`);
  if (decision.decision === "ask") check(decision.questions[0] === "اسم البراند", "the question does not name the gap");
});

Deno.test("with nothing blocking, the agent acts instead of thinking again", () => {
  check(decideFromNote(note([])).decision === "act", "an empty gap list did not act");
});

Deno.test("an assumption is not blocking: the agent states it and moves", () => {
  const decision = decideFromNote(note([{ gap: "لون الخلفية", kind: "assume" }]));
  check(decision.decision === "act", `an assumption stopped the agent (${decision.decision})`);
});

Deno.test("the probe budget is capped, and then it acts on what it has", () => {
  const gaps: WorkingNote["gaps"] = [
    { gap: "أ", kind: "read", probe: "web.search" },
    { gap: "ب", kind: "read", probe: "drive.search" },
    { gap: "ج", kind: "read", probe: "gmail.search" },
  ];
  const first = decideFromNote(note(gaps));
  check(first.decision === "probe" && first.probes.length === THINKING_LIMITS.probes, "the probe cap was not applied");
  const spent = decideFromNote(note(gaps), THINKING_LIMITS.probes);
  check(spent.decision === "act", `a spent probe budget kept thinking (${spent.decision})`);
});

Deno.test("a read gap with no probe is a question, not an endless read", () => {
  const decision = decideFromNote(note([{ gap: "الميزانية", kind: "read" }]));
  check(decision.decision === "ask", `a read gap with no probe did not become a question (${decision.decision})`);
});

Deno.test("a note past the cap is trimmed to the parts that change behaviour", () => {
  const huge = JSON.stringify({
    known: Array.from({ length: 20 }, () => "x".repeat(200)),
    gaps: Array.from({ length: 20 }, () => ({ gap: "y".repeat(200), kind: "user" })),
    approach: "z".repeat(400),
    done: Array.from({ length: 20 }, () => "w".repeat(200)),
  });
  const parsed = parseNote(huge);
  check(parsed, "an oversized note was thrown away instead of trimmed");
  check(parsed!.gaps.length <= 3 && parsed!.known.length <= 3, "the trim kept more than the note needs");
});

Deno.test("an unparseable note is a failure, not an empty success", () => {
  check(parseNote("not json at all") === null, "garbage was accepted as a working note");
  check(parseNote("") === null, "an empty answer was accepted as a working note");
});

Deno.test("the note reads as a note a person can check", () => {
  const decision = decideFromNote(note([{ gap: "اسم البراند", kind: "user" }]));
  const summary = noteSummary(note([{ gap: "اسم البراند", kind: "user" }]), decision);
  check(summary.includes("الطريقة"), "the summary does not say the approach");
  check(summary.includes("اسم البراند"), "the summary does not say what is missing");
  check(summary.includes("القرار"), "the summary does not say what it decided");
});

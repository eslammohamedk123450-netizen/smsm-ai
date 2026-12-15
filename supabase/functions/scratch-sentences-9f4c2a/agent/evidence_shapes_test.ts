import { assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  boundEvidenceResult,
  evidenceIssues,
  evidenceRecord,
  honestyNotes,
  SINGLE_READ_CHAR_LIMIT,
  type EvidenceEntry,
} from "./evidence_state.ts";

/**
 * The six shapes that lost their own evidence, run through the turn's own path.
 *
 * On 15 Dec, six live turns had a completed read - calendar.list_events, goals.list, contributions.mine,
 * invites.link, company.state, learning.ask - and every one of them answered and then appended «خطوة
 * القراءة اشتغلت فعلًا، بس نتيجتها ما وصلتش ليّ». The read had landed; the record did not, because the
 * planner's copy of a skill result was the tool's bare sentence while the evidence list parses entries
 * as objects. `evidenceRecord` owns the record for both consumers now, and these tests hold it to that
 * for the exact six shapes, plus the shapes that would break a narrower fix.
 *
 * The fixtures are the shapes those skills return (each `{ ok, text, data }`, with the payload nested
 * under a name that is not a handle), not a simplification of them: a fix that only works on
 * `{ text }` would pass a weaker test and fail in production.
 */

/** The turn's path, in the same order index.ts runs it: record, bound, then both consumers read it. */
function throughTheTurn(tool: string, result: unknown) {
  const serialized = evidenceRecord(result);
  const bounded = boundEvidenceResult(tool, serialized, 0, SINGLE_READ_CHAR_LIMIT);
  const entries: EvidenceEntry[] = bounded.entry ? [bounded.entry] : [];
  return {
    serialized,
    truncated: bounded.truncated,
    entries,
    issues: evidenceIssues(entries),
    notes: honestyNotes({ reviewUnavailable: false }),
  };
}

/** What a landed read must look like to both consumers: a record, no unreadable, no note. */
function assertLandedRead(tool: string, result: unknown, expectedSentence: string) {
  const turn = throughTheTurn(tool, result);
  assertEquals(turn.entries.length, 1, `${tool}: the read left no evidence entry`);
  assertEquals(turn.issues.unreadable, [], `${tool}: the evidence list called its own record unreadable`);
  assertEquals(turn.notes, [], `${tool}: a note was appended to an answer whose read landed`);
  const parsed = JSON.parse(turn.entries[0].result) as { text?: string };
  assertStringIncludes(parsed.text ?? "", expectedSentence);
  return turn;
}

Deno.test("evidence: calendar.list_events keeps its sentence and is not called unreadable", () => {
  assertLandedRead(
    "calendar.list_events",
    {
      ok: true,
      text: "عندك 3 ميعاد في الفترة دي.\n- 10:00 مراجعة\n- 13:00 غدا",
      data: {
        time_min: "2026-12-15T00:00:00+02:00",
        time_max: "2026-12-22T00:00:00+02:00",
        events: [{ id: "evt_1", title: "مراجعة", start: "2026-12-15T10:00:00+02:00" }],
      },
    },
    "عندك 3 ميعاد",
  );
});

Deno.test("evidence: goals.list keeps its sentence and is not called unreadable", () => {
  assertLandedRead(
    "goals.list",
    {
      ok: true,
      text: "عندك هدفين.\n- قراءة 12 كتاب: 4 من 12\n- جيم: 10 من 30",
      data: { goals: [{ id: "goal_1", title: "قراءة 12 كتاب", current: 4, target: 12 }] },
    },
    "عندك هدفين",
  );
});

Deno.test("evidence: contributions.mine keeps its sentence and is not called unreadable", () => {
  assertLandedRead(
    "contributions.mine",
    {
      ok: true,
      text: "عندك مساهمة واحدة مقبولة، ومهارة واحدة اتقرت منها.",
      data: { contributions: [{ id: "c_1", url: "https://github.com/x/y/pull/7", skill: "TypeScript" }] },
    },
    "مساهمة واحدة",
  );
});

Deno.test("evidence: invites.link keeps its sentence and is not called unreadable", () => {
  assertLandedRead(
    "invites.link",
    {
      ok: true,
      text: "لينك الدعوة بتاعك: https://suly.cloud/i/abc123، وفاضلك 4 دعوات.",
      data: { invite: { url: "https://suly.cloud/i/abc123", remaining: 4 } },
    },
    "لينك الدعوة",
  );
});

Deno.test("evidence: company.state keeps its sentence and is not called unreadable", () => {
  assertLandedRead(
    "company.state",
    {
      ok: true,
      text: "شركتك فيها 3 أقسام، وفي قسمين شغل مفتوح النهاردة.",
      data: { company: { id: "co_1", name: "سولي" }, today: { open: 2 } },
    },
    "شركتك فيها",
  );
});

Deno.test("evidence: learning.ask keeps its sentence and is not called unreadable", () => {
  assertLandedRead(
    "learning.ask",
    {
      ok: true,
      text: "ذاكرت 12 سؤال في الأسبوع اللي فات، و3 لسه محتاجين مراجعة.",
      data: { materials: [{ id: "m_1", questions: 12, due: 3 }] },
    },
    "ذاكرت 12 سؤال",
  );
});

Deno.test("evidence: the old shape - a bare sentence - is what the note fired on", () => {
  // This is what those six results used to be stored as. It must still read as unreadable, because that
  // is the regression this whole path exists to prevent: if a future change goes back to storing the
  // sentence alone, this assertion is the one that says so.
  const bare: EvidenceEntry[] = [{ tool: "goals.list", result: "عندك هدفين." }];
  assertEquals(evidenceIssues(bare).unreadable, ["goals.list"]);
});

Deno.test("evidence: a result with a handle carries the handle beside the sentence", () => {
  const turn = assertLandedRead(
    "invites.link",
    { ok: true, text: "اللينك جاهز.", data: { url: "https://suly.cloud/i/abc123" } },
    "اللينك جاهز",
  );
  const parsed = JSON.parse(turn.entries[0].result) as { handles?: Record<string, string> };
  assertEquals(parsed.handles?.url, "https://suly.cloud/i/abc123");
});

Deno.test("evidence: a skill's payload does not travel - only its sentence and its handles do", () => {
  const turn = assertLandedRead(
    "calendar.list_events",
    {
      ok: true,
      text: "عندك 3 ميعاد في الفترة دي.",
      data: { events: [{ id: "evt_1", title: "مراجعة" }, { id: "evt_2", title: "غدا" }] },
    },
    "عندك 3 ميعاد",
  );
  // The nested rows stay behind: two truths in one record is one too many, and a field the model can
  // read as a verdict is how a permission record once became a sentence about his repository.
  assertEquals(turn.entries[0].result.includes("evt_1"), false);
});

Deno.test("evidence: a result with no sentence at all is still a record", () => {
  const turn = throughTheTurn("company.state", { ok: true, data: { company: { id: "co_1" } } });
  assertEquals(turn.issues.unreadable, []);
  assertEquals(turn.notes, []);
  assertEquals(turn.entries.length, 1);
});

Deno.test("evidence: a value rather than a result is wrapped, not left as a bare string", () => {
  for (const value of ["نص عادي", 42, ["a", "b"], null]) {
    const turn = throughTheTurn("goals.list", value);
    assertEquals(turn.issues.unreadable, [], `a ${typeof value} result was called unreadable`);
    assertEquals(turn.entries.length, 1);
  }
});

Deno.test("evidence: a result that cannot be serialized is a record, not an unreadable one", () => {
  const circular: Record<string, unknown> = { ok: true, text: "تمام" };
  circular.self = circular;
  const turn = throughTheTurn("company.state", circular);
  assertEquals(turn.issues.unreadable, []);
  assertEquals(turn.entries.length, 1);
});

Deno.test("evidence: a read too long for the budget is marked cut, and that is not a note in the reply", () => {
  // The sentence is what travels: a skill result's payload is carried only where it is a handle, so a
  // result is long when its own words are long, not when its data is.
  const turn = throughTheTurn("calendar.list_events", {
    ok: true,
    text: `عندك مواعيد كتير.\n${"- ميعاد في يوم من أيام الأسبوع الجاي\n".repeat(400)}`,
    data: { events: Array.from({ length: 400 }, (_, index) => ({ id: `evt_${index}` })) },
  });
  assertEquals(turn.truncated, true);
  assertEquals(turn.issues.unreadable, []);
  assertEquals(turn.issues.truncated, ["calendar.list_events"]);
  // The cut is a fact for the prompt now; nothing about our budget reaches the person's reply.
  assertEquals(turn.notes, []);
});

Deno.test("evidence: the only note a reply may carry is the review one", () => {
  assertEquals(honestyNotes({ reviewUnavailable: false }), []);
  assertEquals(honestyNotes({ reviewUnavailable: true }).length, 1);
});

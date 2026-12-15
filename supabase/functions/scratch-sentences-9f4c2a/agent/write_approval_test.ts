// supabase/functions/ai-router/agent/write_approval_test.ts
//
// The rule this file pins: a card that showed one set of arguments cannot execute another set on
// the confirmed turn. Each case below is one way the two sets can come apart, and the last one is
// the whole point - the write does not run.

import { canonicalJson, firstChangedField, runApprovedWrite, writeApprovalReply, writeApprovalVerdict } from "./write_approval.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const approved = {
  tool: "calendar.create_event",
  preview: { title: "Standup", start: "2026-12-15T10:00:00+02:00", end: "2026-12-15T10:30:00+02:00", guests: ["team@example.com"] },
};

Deno.test("the arguments the card showed are accepted", () => {
  const verdict = writeApprovalVerdict(approved, "calendar.create_event", { ...approved.preview });
  check(verdict.ok, `the card's own arguments were refused: ${JSON.stringify(verdict)}`);
});

Deno.test("key order does not make an argument change", () => {
  const reordered = { guests: ["team@example.com"], end: "2026-12-15T10:30:00+02:00", start: "2026-12-15T10:00:00+02:00", title: "Standup" };
  check(writeApprovalVerdict(approved, "calendar.create_event", reordered).ok, "the same values in another order were read as a change");
});

Deno.test("a changed time refuses and names the field", () => {
  const verdict = writeApprovalVerdict(approved, "calendar.create_event", { ...approved.preview, start: "2026-12-15T23:00:00+02:00" });
  check(!verdict.ok, "a changed start time was accepted");
  check(!verdict.ok && verdict.reason === "argument_changed", `the reason was ${!verdict.ok ? verdict.reason : "ok"}`);
  check(!verdict.ok && verdict.field === "start", `the refusal named ${!verdict.ok ? verdict.field : "nothing"} instead of start`);
});

Deno.test("a changed guest refuses: the person approved a different audience", () => {
  const verdict = writeApprovalVerdict(approved, "calendar.create_event", { ...approved.preview, guests: ["someone-else@example.com"] });
  check(!verdict.ok && verdict.field === "guests", "a changed guest list was accepted");
});

Deno.test("a field the card never showed refuses", () => {
  const verdict = writeApprovalVerdict(approved, "calendar.create_event", { ...approved.preview, location: "elsewhere" });
  check(!verdict.ok && verdict.field === "location", "an extra field the card never showed was accepted");
});

Deno.test("a different tool refuses even when the arguments look the same", () => {
  const verdict = writeApprovalVerdict(approved, "calendar.delete_event", { ...approved.preview });
  check(!verdict.ok && verdict.reason === "tool_changed", "a confirmation for another tool ran on this card");
});

Deno.test("a confirmation with no approval on record refuses", () => {
  const verdict = writeApprovalVerdict(null, "calendar.create_event", { ...approved.preview });
  check(!verdict.ok && verdict.reason === "no_approval_on_record", "a confirmation with nothing on record was accepted");
  check(writeApprovalReply(verdict).length > 0, "the refusal had no words for the person");
});

Deno.test("the confirmed turn with different arguments does not execute the write", async () => {
  let executed = 0;
  const outcome = await runApprovedWrite(approved, "calendar.create_event", { ...approved.preview, title: "Deleted everything" }, async () => {
    executed += 1;
    return { status: "created" };
  });
  check(!outcome.ok, "the write ran with arguments the card never showed");
  check(executed === 0, `the executor was called ${executed} times for a refused write`);
  check(!outcome.ok && outcome.reply.includes("title"), "the refusal did not name the field that changed");
});

Deno.test("the confirmed turn with the card's own arguments does execute", async () => {
  let executed = 0;
  const outcome = await runApprovedWrite(approved, "calendar.create_event", { ...approved.preview }, async () => {
    executed += 1;
    return { status: "created" };
  });
  check(outcome.ok, "the card's own arguments were refused");
  check(executed === 1, `the executor ran ${executed} times instead of once`);
});

Deno.test("nested values are compared, not just their keys", () => {
  const nested = { tool: "github.commit", preview: { repo: "suly", branch: "main", path: "a.ts", content: "one", message: "m" } };
  const verdict = writeApprovalVerdict(nested, "github.commit", { ...nested.preview, content: "two" });
  check(!verdict.ok && verdict.field === "content", "a changed file body was accepted");
  check(canonicalJson({ b: 1, a: 2 }) === canonicalJson({ a: 2, b: 1 }), "canonicalJson depends on key order");
  check(firstChangedField({ a: 1 }, { a: 1 }) === null, "firstChangedField invented a difference");
});

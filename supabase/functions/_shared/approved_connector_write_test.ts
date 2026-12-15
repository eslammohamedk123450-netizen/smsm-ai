// supabase/functions/_shared/approved_connector_write_test.ts
//
// The order that costs money, on the connector's composition: a malformed card never spends the
// approval, the claim is taken before the write, and every refusal comes back with words a person can
// read rather than a silence.

import { runApprovedConnectorWrite, type ApprovedConnectorWriteInput } from "./approved_connector_write.ts";
import { APPROVED_WRITE_WORDS, type ApprovedWriteRow } from "./approved_write_execution.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const TTL = 15 * 60 * 1000;
const NOW = Date.parse("2026-12-15T18:00:00Z");

function row(overrides: Partial<ApprovedWriteRow> = {}): ApprovedWriteRow {
  return {
    requestId: "6f1a3d2c-8b47-5e69-9c05-2d7b4e8f1a30",
    originalText: "ابعت للعميل",
    payload: { to: "someone@example.com", subject: "Report", body: "attached" },
    objectRef: "draft-123",
    createdAt: new Date(NOW - 60_000).toISOString(),
    ...overrides,
  };
}

function harness(overrides: Partial<ApprovedConnectorWriteInput> = {}) {
  const calls: string[] = [];
  const executed: Array<Record<string, unknown>> = [];
  const input: ApprovedConnectorWriteInput = {
    row: row(),
    userId: "user-1",
    now: () => NOW,
    ttlMs: TTL,
    claim: async () => { calls.push("claim"); return true; },
    validate: () => { calls.push("validate"); return { ok: true }; },
    execute: async (payload) => { calls.push("execute"); executed.push(payload); return { toolSlug: "GMAIL_SEND_EMAIL" }; },
    ...overrides,
  };
  return { input, calls, executed };
}

Deno.test("validate, then claim, then write - in that order", async () => {
  const { input, calls, executed } = harness();
  const outcome = await runApprovedConnectorWrite(input);
  check(outcome.ok, `an approved connector write did not run: ${JSON.stringify(outcome)}`);
  check(calls.join(",") === "validate,claim,execute", `the order was ${calls.join(",")}`);
  check(executed.length === 1, `the write ran ${executed.length} times`);
});

Deno.test("a payload the tool would refuse never spends the approval", async () => {
  const { input, calls, executed } = harness({ validate: () => { calls.push("validate"); return { ok: false, reason: "missing_field" }; } });
  const outcome = await runApprovedConnectorWrite(input);
  check(!outcome.ok, "a malformed card ran a write");
  check(!outcome.ok && outcome.reason === "no_approved_payload", `the refusal did not name the reason: ${JSON.stringify(outcome)}`);
  check(executed.length === 0, "a malformed card reached the write");
  check(!calls.includes("claim"), `the claim was spent on a malformed card (${calls.join(",")})`);
});

Deno.test("a refused claim runs nothing and says the card was already used", async () => {
  const { input, executed } = harness({ claim: async () => false });
  const outcome = await runApprovedConnectorWrite(input);
  check(!outcome.ok && outcome.reason === "already_decided", `a refused claim did not refuse: ${JSON.stringify(outcome)}`);
  check(!outcome.ok && outcome.words === APPROVED_WRITE_WORDS.already_decided, "the person was not told the card was already used");
  check(executed.length === 0, "the write ran after the claim was refused");
});

Deno.test("a stale card refuses with the expiry sentence", async () => {
  const { input, executed } = harness({ row: row({ createdAt: new Date(NOW - TTL - 1).toISOString() }) });
  const outcome = await runApprovedConnectorWrite(input);
  check(!outcome.ok && outcome.reason === "stale_approval", `a stale card was not refused: ${JSON.stringify(outcome)}`);
  check(!outcome.ok && outcome.words === APPROVED_WRITE_WORDS.stale_approval, "the person was not told the card expired");
  check(executed.length === 0, "a stale card ran a write");
});

Deno.test("the write receives the card's payload, not the text", async () => {
  const approved = row({ payload: { to: "vendor@example.com", subject: "S", body: "the card's fields" } });
  const { input, executed } = harness({ row: approved });
  await runApprovedConnectorWrite(input);
  const sent = executed[0];
  check(sent.to === "vendor@example.com", `the wrong recipient: ${JSON.stringify(sent)}`);
  check(!JSON.stringify(sent).includes(approved.originalText), "the approved text was executed instead of the payload");
});

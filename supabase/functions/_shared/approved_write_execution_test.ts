// supabase/functions/_shared/approved_write_execution_test.ts
//
// The three things that cost money rather than time, each with a test that fails if the order changes:
// the claim is consumed before the write, the payload that runs is the payload the card showed, and a
// second press runs nothing.

import { runApprovedWrite, type ApprovedWriteDeps, type ApprovedWriteRow } from "./approved_write_execution.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const TTL = 15 * 60 * 1000;
const NOW = Date.parse("2026-12-15T18:00:00Z");

function row(overrides: Partial<ApprovedWriteRow> = {}): ApprovedWriteRow {
  return {
    requestId: "6f1a3d2c-8b47-5e69-9c05-2d7b4e8f1a30",
    originalText: "ابعت للعميل إن العرض جاهز",
    payload: { to: "someone@example.com", subject: "Report", body: "attached" },
    objectRef: "draft-123",
    createdAt: new Date(NOW - 60_000).toISOString(),
    ...overrides,
  };
}

/** Records every dependency call, in order, so a test can assert the sequence rather than the outcome. */
function deps(overrides: Partial<ApprovedWriteDeps> = {}): { deps: ApprovedWriteDeps; calls: string[]; executed: Array<Record<string, unknown>> } {
  const calls: string[] = [];
  const executed: Array<Record<string, unknown>> = [];
  const base: ApprovedWriteDeps = {
    now: () => NOW,
    ttlMs: TTL,
    claim: async () => {
      calls.push("claim");
      return true;
    },
    execute: async (payload) => {
      calls.push("execute");
      executed.push(payload);
      return { status: "sent" };
    },
  };
  return { deps: { ...base, ...overrides }, calls, executed };
}

Deno.test("the claim is consumed before the write, and the write runs once", async () => {
  const { deps: d, calls, executed } = deps();
  const outcome = await runApprovedWrite(row(), "user-1", d);
  check(outcome.ok, `an approved write did not run: ${JSON.stringify(outcome)}`);
  check(calls.join(",") === "claim,execute", `the order was ${calls.join(",")} - the claim must be taken before the write`);
  check(executed.length === 1, `the write ran ${executed.length} times`);
});

Deno.test("the payload that runs is the payload the card showed, never the text", async () => {
  const { deps: d, executed } = deps();
  const approved = row({ payload: { to: "vendor@example.com", subject: "Different", body: "the card's fields" } });
  await runApprovedWrite(approved, "user-1", d);
  check(executed.length === 1, "the write did not run");
  const sent = executed[0];
  check(sent.to === "vendor@example.com", `the wrong recipient was used: ${JSON.stringify(sent)}`);
  check(sent.body === "the card's fields", "the body sent was not the card's body");
  const serialised = JSON.stringify(sent);
  check(!serialised.includes(approved.originalText), "the approved text was executed instead of the card's payload");
});

Deno.test("a refused claim runs nothing at all", async () => {
  const { deps: d, calls, executed } = deps({ claim: async () => { calls.push("claim"); return false; } });
  const outcome = await runApprovedWrite(row(), "user-1", d);
  check(!outcome.ok && outcome.reason === "already_decided", `a refused claim did not refuse: ${JSON.stringify(outcome)}`);
  check(executed.length === 0, `the write ran ${executed.length} times after the claim was refused`);
  check(calls.join(",") === "claim", `the order was ${calls.join(",")} - nothing may run after a refused claim`);
});

Deno.test("a second press on the same card runs nothing", async () => {
  let claimed = false;
  const { deps: d, executed } = deps({
    claim: async () => {
      if (claimed) return false;
      claimed = true;
      return true;
    },
  });
  const first = await runApprovedWrite(row(), "user-1", d);
  const second = await runApprovedWrite(row(), "user-1", d);
  check(first.ok, "the first press did not run");
  check(!second.ok && second.reason === "already_decided", `the second press was not refused: ${JSON.stringify(second)}`);
  check(executed.length === 1, `the write ran ${executed.length} times for two presses`);
});

Deno.test("a card with no payload refuses and claims nothing", async () => {
  for (const payload of [null, {}]) {
    const { deps: d, calls, executed } = deps();
    const outcome = await runApprovedWrite(row({ payload }), "user-1", d);
    check(!outcome.ok && outcome.reason === "no_approved_payload", `an empty card was not refused: ${JSON.stringify(outcome)}`);
    check(executed.length === 0, "a write ran on a card that showed no fields");
    check(calls.length === 0, `the claim was consumed for a card with nothing to run (${calls.join(",")})`);
  }
});

Deno.test("a card past its window refuses and claims nothing", async () => {
  const { deps: d, calls, executed } = deps();
  const outcome = await runApprovedWrite(row({ createdAt: new Date(NOW - TTL - 1).toISOString() }), "user-1", d);
  check(!outcome.ok && outcome.reason === "stale_approval", `a stale card was not refused: ${JSON.stringify(outcome)}`);
  check(executed.length === 0, "a stale card ran a write");
  check(calls.length === 0, "a stale card consumed the claim");
});

Deno.test("a missing row refuses rather than throwing", async () => {
  const { deps: d, calls } = deps();
  const outcome = await runApprovedWrite(null, "user-1", d);
  check(!outcome.ok && outcome.reason === "stale_approval", `a missing row was not refused: ${JSON.stringify(outcome)}`);
  check(calls.length === 0, "a missing row reached a dependency");
});

Deno.test("an unparseable timestamp refuses rather than running", async () => {
  const { deps: d, executed } = deps();
  const outcome = await runApprovedWrite(row({ createdAt: "not a date" }), "user-1", d);
  check(!outcome.ok && outcome.reason === "stale_approval", `an unparseable card was not refused: ${JSON.stringify(outcome)}`);
  check(executed.length === 0, "an unparseable card ran a write");
});

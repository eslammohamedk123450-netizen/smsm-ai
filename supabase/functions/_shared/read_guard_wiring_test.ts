// The router's two read guards, checked against its own source.
//
// They are closures inside a request handler, so the honest way to pin them here is to read the file
// and assert the wiring: a guard that is written and never called is the failure this catches.
import { assert } from "jsr:@std/assert";

const SOURCE = await Deno.readTextFile(new URL("../ai-router/index.ts", import.meta.url));

Deno.test("a mailbox is read once per turn, and the surface shrinks after it lands", () => {
  assert(SOURCE.includes("let mailboxReadLanded = false"), "the per-turn read flag is declared");
  assert(SOURCE.includes("if (!mailboxReadLanded && connectorReadLanded(tool, result))"), "the flag is set from a landed read");
  assert(SOURCE.includes("sameServiceReadTool(candidate.name, connectorRequest?.toolkit ?? null)"), "the read tools are the ones removed");
  const landedAt = SOURCE.indexOf("if (!mailboxReadLanded && connectorReadLanded(tool, result))");
  const recordedAt = SOURCE.indexOf('await recordToolExecution(tool, input, result, "completed");');
  assert(recordedAt > 0 && landedAt > recordedAt, "the guard runs on the tool result, not before it");
});

Deno.test("one read cannot take the whole evidence budget", () => {
  assert(SOURCE.includes("SINGLE_READ_CHAR_LIMIT"), "a single read has its own bound");
  const calls = SOURCE.match(/boundEvidenceResult\([^)]*SINGLE_READ_CHAR_LIMIT\)/g) ?? [];
  assert(calls.length === 2, `both evidence paths pass the single-read bound, found ${calls.length}`);
});

Deno.test("a read that already ran cannot run again, whatever the surface says", () => {
  assert(SOURCE.includes("if (mailboxReadLanded && sameServiceReadTool(tool, connectorRequest?.toolkit ?? null))"), "the execute path refuses a second read");
  assert(SOURCE.includes("tool_read_already_ran:"), "and the refusal names itself");
});

Deno.test("a composed answer carries neither the review note nor the truncation note", () => {
  assert(SOURCE.includes("reviewUnavailable: reviewUnavailable && withheldBy === null && !answerIsTheRows"), "the review note is off for the rows");
  assert(SOURCE.includes("truncated: evidenceTruncated && !servedFromConnectorRows && !answerIsTheRows"), "and so is the truncation note");
});

Deno.test("the mailbox-read guard is the tested module, not a closure in the handler", () => {
  // What the function answers is proven in ai-router/read_landed_test.ts, against the exact object the
  // connector branch returns. This pins only the wiring: the handler uses that module, so a fix cannot
  // land in a copy the tests do not run.
  assert(SOURCE.includes('import { connectorReadLanded, sameServiceReadTool } from "./read_landed.ts";'), "the handler imports the tested predicates");
  assert(!SOURCE.includes("function connectorReadLanded("), "and does not carry its own copy");
  assert(SOURCE.includes("if (!mailboxReadLanded && connectorReadLanded(tool, result))"), "a landed read sets the flag");
});

Deno.test("a failed turn never ships a composed read, and never clears the failure", () => {
  assert(
    SOURCE.includes("const composedRead = connectorReadCompleted && !operationalReply ? connectorReadAnswer : null;"),
    "the composed read is a value, so null means there is nothing to serve",
  );
  assert(SOURCE.includes("if (composedRead && loopResult.status !== \"failed\") {"), "a failed turn does not serve it");
  // The clears stay, but only inside the guarded block: on a completed turn they are correct, and on a
  // failed one the block does not run at all.
  const guardAt = SOURCE.indexOf('if (composedRead && loopResult.status !== "failed") {');
  const clearsAt = SOURCE.indexOf("agentFailureReason = null", guardAt);
  assert(clearsAt > guardAt && clearsAt - guardAt < 400, "the clears are inside the guarded block, not before it");
});

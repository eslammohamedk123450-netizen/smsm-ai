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

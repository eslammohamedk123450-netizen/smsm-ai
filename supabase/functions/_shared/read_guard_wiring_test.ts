// The router's two read guards, checked against its own source.
//
// They are closures inside a request handler, so the honest way to pin them here is to read the file
// and assert the wiring: a guard that is written and never called is the failure this catches.
import { assert } from "jsr:@std/assert";

const SOURCE = await Deno.readTextFile(new URL("../ai-router/index.ts", import.meta.url));
const COMPOSIO = await Deno.readTextFile(new URL("./composio.ts", import.meta.url));

Deno.test("a mailbox is read once per turn, and the surface shrinks after it lands", () => {
  assert(SOURCE.includes("let mailboxReadLanded = false"), "the per-turn read flag is declared");
  assert(SOURCE.includes("if (!mailboxReadLanded && connectorReadLanded(tool, result))"), "the flag is set from a landed read");
  assert(SOURCE.includes("sameServiceReadTool(candidate.name, connectorRequest?.toolkit ?? null)"), "the read tools are the ones removed");
  const landedAt = SOURCE.indexOf("if (!mailboxReadLanded && connectorReadLanded(tool, result))");
  // 22 Dec: the execution record takes the tool's own verdict now, so the call carries the refusal
  // instead of assuming success. The ordering this test guards - the guard runs on the result, after
  // the call is recorded - is unchanged.
  const recordedAt = SOURCE.indexOf('await recordToolExecution(tool, input, result, resultRefusal ? "failed" : "completed", resultRefusal);');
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

Deno.test("no composed read is served at all, and a connector turn is reviewed like any other", () => {
  // This used to pin the opposite: that a failed turn never served the composed read. The composed
  // read itself is gone - a template in _shared/composio.ts wrote his answer out of the rows and the
  // reply was that string, which on 15 Dec read to him like raw text pasted into the chat. Rows are
  // now the model's evidence, so what is pinned is that the string path cannot come back quietly.
  assert(!SOURCE.includes("const composedRead"), "the composed read is not served any more");
  assert(!SOURCE.includes("composeConnectorReadAnswer(toolkit"), "and nothing composes an answer from the rows");
  assert(SOURCE.includes("answerIsTheRows = false"), "a connector turn is reviewed like any other");
  assert(COMPOSIO.includes("telling:"), "the connector context carries how to tell him, not just the rows");
});

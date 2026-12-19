// The gate row keeps the length and the digest, and never the reply's text.
//
// Between 17 and 19 Dec the gate row carried the first 240 characters of both sides, at the owner's
// request, so a reply that came out cut could be traced to the gate that cut it. On 19 Dec he
// reversed it for this row: the table built to keep a reply's text out of the log was the one
// storing it, while the comment above the write said it stored none. `before_chars` and the keyed
// digest stay; the head of the text goes. The `answer_stage:` rows are a separate record, written by
// recordAnswerStage, and they keep their text on purpose - so this test names the boundary instead
// of asserting that no row anywhere carries text.
//
// The assertion is on the source because recordAnswerGate closes over the request's Supabase client
// and user; what can be pinned here is that the gate branch writes the row answerGateRow built, with
// nothing spliced into it, and that the stage branch still writes its own.

import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";

const ROUTER = await Deno.readTextFile(new URL("./index.ts", import.meta.url));

const gateAt = ROUTER.indexOf("const recordAnswerGate = async");
const stageAt = ROUTER.indexOf("const recordAnswerStage = async");
assert(gateAt > 0, "recordAnswerGate is gone");
assert(stageAt > gateAt, "recordAnswerStage no longer follows recordAnswerGate, so this test cannot bound the gate branch");

const gate = ROUTER.slice(gateAt, stageAt);
const stage = ROUTER.slice(stageAt, ROUTER.indexOf("const startedAt = Date.now();", stageAt));

Deno.test("the gate row is written as answerGateRow built it", () => {
  assert(gate.includes("await answerGateRow("), "the gate row is no longer built by answerGateRow");
  assert(gate.includes("args: row.args,"), "the gate row's args are spliced after answerGateRow, so the row can carry text again");
});

Deno.test("the gate row carries no part of the reply's text", () => {
  assert(!gate.includes("before_head"), "the gate row writes before_head again: the row built to keep a reply's text out of the log is storing it");
  assert(!gate.includes("after_head"), "the gate row writes after_head again");
  assert(!gate.includes("slice(0, 240)"), "the gate row cuts text to 240 characters and writes it again");
});

Deno.test("the answer_stage rows keep their text, which is the other record", () => {
  assert(stage.includes("before_head"), "the stage rows lost the text they exist to carry");
  assert(stage.includes("after_head"), "the stage rows lost the text they exist to carry");
});

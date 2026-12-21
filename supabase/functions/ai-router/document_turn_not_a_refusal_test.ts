// supabase/functions/ai-router/document_turn_not_a_refusal_test.ts
//
// A file turn that answered is not a failure.
//
// Measured 21 Dec, after v678: two invoice turns answered with the file's own total (51,300) and its
// last due date, the reviewer approved both, `withheld_by` was null - and both closed as
// `suly_ai_request_events.status = error` with `error_summary = no_tool_ran_refusal`. The file arrives
// as text in the user's message, no tool produces it, so the loop was told the turn needed tool work
// and recorded the answer it got as a refusal. Every monitor reads those rows, and the benchmark's own
// T4 reason string reads this one: a row that calls a delivered answer a refusal makes a healthy turn
// look broken and a real failure look the same.
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { toolWorkRequiredFor } from "../_shared/tool_need.ts";

const ROUTER = await Deno.readTextFile(new URL("./index.ts", import.meta.url));

Deno.test("a turn that carries a file needs no tool, and the same words without one still do", () => {
  const ask = "خد الملف ده ولخصه: المبلغ الإجمالي وآخر ميعاد للسداد";
  // Without a file this is work a tool has to do - the guard that existed before today, unchanged.
  assertEquals(toolWorkRequiredFor(ask), true);
  // With the file in the message the source has already arrived.
  assertEquals(toolWorkRequiredFor(ask, [], { documentProvided: true }), false);
  // A door the model opened on its own still requires its family, file or no file.
  assertEquals(toolWorkRequiredFor(ask, ["calendar"], { documentProvided: true }), false);
});

Deno.test("the loop is told about the document on both call sites", () => {
  const calls = ROUTER.split("documentProvided: Boolean(pendingDocument || storedFileText)").length - 1;
  assertEquals(calls, 2, `only ${calls} of the two toolWorkRequiredFor call sites know the turn carries a file`);
});

Deno.test("a served, approved answer is not recorded as a refusal", () => {
  const at = ROUTER.indexOf("const noToolRefusal = noToolCompletion");
  if (at < 0) throw new Error("the refusal row no longer names its own condition");
  const block = ROUTER.slice(at, at + 600);
  assertEquals(
    block.includes('noToolCompletion && !(reviewVerdict === "approved" && withheldBy === null)'),
    true,
    "the row can still call a delivered, approved answer a no-tool refusal",
  );
  assertEquals(block.includes('servedRefusal ? (noToolRefusal ? "no_tool_ran_refusal"'), true, "the reason string is written from something other than the corrected condition");
});

import { assertEquals } from "jsr:@std/assert";
import { shouldRefuseNoToolCompletion } from "./tool_need.ts";


Deno.test("the no-tool guard leaves an answer alone when the work left rows or the answer is honest", () => {
  const base = { status: "completed" as const, toolWorkRequired: true, toolStepsCompleted: 0, toolStepsFailed: 0 };
  // The 16 Dec dollar turn: a sourced answer with four links, no tool step counted, guard fired anyway.
  assertEquals(shouldRefuseNoToolCompletion({ ...base, evidenceRowCount: 3 }), false);
  // The same turn's answer before the guard: an honest "I don't know the price".
  assertEquals(shouldRefuseNoToolCompletion({ ...base, evidenceRowCount: 0, answer: "مش عارفة السعر النهاردة بالظبط، بيتغيّر على طول." }), false);
  // No rows, no honest answer: the guard still does its job.
  assertEquals(shouldRefuseNoToolCompletion({ ...base, evidenceRowCount: 0, answer: "السعر النهاردة 52.49 جنيه." }), true);
  // A tool that ran is not this guard's case, as before.
  assertEquals(shouldRefuseNoToolCompletion({ ...base, evidenceRowCount: 0, toolStepsCompleted: 1 }), false);
});

import { assertEquals, assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { loggableModelInput, MODEL_INPUT_LOG_LIMIT, shouldKeepModelInput } from "../attempt_health.ts";

Deno.test("the logged input is the system rules, the conversation and the step note, in that order", () => {
  const text = loggableModelInput({
    system: "rules",
    messages: [{ role: "user", content: "بتكلم صاحب الشقة عن البويلر" }, { role: "assistant", content: "أهلاً" }],
    stepNote: ["step 1 note"],
  });
  assert(text.startsWith("## system\nrules"), text.slice(0, 40));
  assert(text.indexOf("user: بتكلم صاحب الشقة") > text.indexOf("## system"));
  assert(text.indexOf("## step note") > text.indexOf("assistant: أهلاً"));
  assert(text.includes("step 1 note"));
});

Deno.test("an empty part contributes no heading", () => {
  const text = loggableModelInput({ system: "  ", messages: [], stepNote: [] });
  assertEquals(text, "");
  // A blank message is not a message: the heading would claim a conversation that was not there.
  assertEquals(loggableModelInput({ messages: [{ role: "user", content: "  " }] }), "");
});

Deno.test("a runaway input is cut, and says so", () => {
  const text = loggableModelInput({ system: "x".repeat(MODEL_INPUT_LOG_LIMIT + 500) });
  assertEquals(text.length, MODEL_INPUT_LOG_LIMIT + "\n…[cut]".length);
  assert(text.endsWith("…[cut]"), text.slice(-20));
});

Deno.test("a failed turn or a reviewed turn is kept, an ordinary success is not", () => {
  assertEquals(shouldKeepModelInput({ failed: true, reviewed: false }), true);
  assertEquals(shouldKeepModelInput({ failed: false, reviewed: true }), true);
  assertEquals(shouldKeepModelInput({ failed: false, reviewed: false }), false);
});

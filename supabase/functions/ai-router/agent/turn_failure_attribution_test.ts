// A failure sentence may not be wider than what the turn did.
//
// Measured 20 Dec on turn 93e75aee: the turn ended in turn_deadline and the person read «فوقفت قبل ما
// يبقى معايا رد كامل», while task.create had succeeded in the same turn and user_tasks held the
// reminder (d238d04b, run_at 2026-12-21T07:00Z). Told the work was not done, the person asks again for
// something that already exists.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { COMPLETED_WORK_SENTENCES, FAILURE_SENTENCES, PRESSURE_ANSWER, failureSentenceFor } from "../../_shared/turn_failure.ts";

Deno.test("a turn that ran steps before it ran out of time does not say it stopped before answering", () => {
  const plain = failureSentenceFor("turn_deadline");
  const withWork = failureSentenceFor("turn_deadline", { completedWork: true });
  assertEquals(plain, FAILURE_SENTENCES.turn_deadline);
  assertEquals(withWork, COMPLETED_WORK_SENTENCES.turn_deadline);
  assert(withWork !== plain, "a turn with completed steps reads the same sentence as one with none");
  assertEquals(/فوقفت قبل ما يبقى معايا رد كامل/u.test(withWork), false, `the sentence still says the reply never came: ${withWork}`);
  assertEquals(/ما اتنفذش|مش اتعمل/u.test(withWork), false, `the sentence still says nothing was done: ${withWork}`);
  assert(/نفّذت جزء/u.test(withWork), "the sentence does not say what did happen");
});

Deno.test("a turn that completed nothing keeps the plain sentence", () => {
  assertEquals(failureSentenceFor("turn_deadline", { completedWork: false }), FAILURE_SENTENCES.turn_deadline);
  assertEquals(failureSentenceFor("turn_deadline", {}), FAILURE_SENTENCES.turn_deadline);
});

Deno.test("a cause with no sentence of its own is not re-attributed", () => {
  // No entry, so completed work cannot invent one: the code keeps its own words, or the pressure line.
  // 21 Dec: `max_steps` was the example here, and it has its own completed-work sentence now - the
  // rule that no path returns nothing while it holds a finished result. The example is a code the
  // table has never heard of, and the rule still holds for it.
  assertEquals(failureSentenceFor("something_unheard_of", { completedWork: true }), PRESSURE_ANSWER);
  assertEquals(failureSentenceFor("planner_failed", { completedWork: true }), FAILURE_SENTENCES.planner_failed);
});

Deno.test("the router attributes the sentence from the steps the loop completed", async () => {
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  assert(source.includes("completedWork: toolStepsCompleted > 0"), "the loop failure does not tell the sentence whether steps ran");
  assert(source.includes("return failureSentenceFor(failure.reason, options);"), "the one door does not pass the attribution through");
});

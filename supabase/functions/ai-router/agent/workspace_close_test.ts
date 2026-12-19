// A workspace that ends takes its open steps with it.
//
// Measured 19 Dec on workspace 50e92654: the code closed the workspace at 08:52:02 and left
// agent-loop-step-0 `running`. The workspace said failed, the step under it said in flight, and the
// person's steps panel, the benchmark and the door watch all read work that ended two hours ago as
// work still happening. The sweeper closes the children of a workspace it strands; this is the other
// half - the children of a workspace that ends in the code, which the sweeper never sees.
//
// The assertion is on the source because the branch needs a Supabase client and a live workspace to
// run; what can be pinned here is that the branch exists, that it is reached only on a terminal
// status, and that it says who closed the row.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

const ROUTER = await Deno.readTextFile(new URL("../index.ts", import.meta.url));

Deno.test("a terminal workspace closes the steps it was running", () => {
  assert(ROUTER.includes("if (terminal) {"), "the terminal branch is gone, so open steps outlive their workspace");
  const at = ROUTER.indexOf("if (terminal) {");
  const block = ROUTER.slice(at, at + 2600);
  assert(block.includes('.in("status", ["running", "reviewing", "waiting_approval", "retrying"])'),
    "the close does not name the open statuses, so a step in one of them survives");
  assert(block.includes('closed_by: "code"'), "the row does not say who closed it");
  assert(block.includes("completed_at: stamp"), "a closed step keeps no completion time");
});

Deno.test("the sweep and the code mark their rows differently", () => {
  // The sweeper writes closed_by: 'sweep' in its own migration; the code writes 'code' here. A row
  // that does not say which one closed it makes "the code stopped working" look like "the sweep
  // caught it", which is the difference between a fixed defect and a hidden one.
  assert(ROUTER.includes('closed_by: "code"'));
  assertEquals(ROUTER.includes('closed_by: "sweep"'), false, "the router claims to be the sweeper");
});

Deno.test("the close keeps what the step decided instead of replacing it", () => {
  // 12:19 benchmark, six of ten turns: the close wrote `result: {closed_by, reason}` over the step's own
  // result, so a row that said the step failed could not say what the step decided. A row that cannot
  // say what it decided is a row that cannot be judged.
  const at = ROUTER.indexOf("if (terminal) {");
  const block = ROUTER.slice(at, at + 2600);
  assert(block.includes("...previous"), "the close no longer merges the step's own result");
  assertEquals(block.includes('result: { closed_by: "code", reason: "workspace_closed" }'), false,
    "the close replaces the step's result again, so the decision it recorded is lost");
});

Deno.test("a step the loop finished is completed, not closed as a failure", () => {
  // Two of those six turns had finished the step the close marked failed. The loop's own final status
  // is handed to the close, and a step it finished reads completed.
  const at = ROUTER.indexOf("if (terminal) {");
  const block = ROUTER.slice(at, at + 2600);
  assert(block.includes("loopStepStatuses"), "the close does not receive the loop's own step statuses");
  assert(block.includes('status: "completed"'), "a finished step is still written as a failure");
  assert(ROUTER.includes("new Map(loopResult.steps"), "the terminal update does not pass the loop's step statuses");
});

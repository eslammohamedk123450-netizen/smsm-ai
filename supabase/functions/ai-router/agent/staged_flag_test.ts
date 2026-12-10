import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { stagedRequestOutcome } from "./staged_flag.ts";

Deno.test("a failed staged turn is recorded as a failed request, not a completed one", () => {
  // Found by the wording lane: the request row said completed for a turn that sent the failure
  // sentence, which would have poisoned any later count of failures.
  assertEquals(stagedRequestOutcome("error"), { status: "failed", errorCode: "staged_turn_failed" });
});

Deno.test("a staged turn that answered keeps its completed row and no error code", () => {
  assertEquals(stagedRequestOutcome("completed"), { status: "completed", errorCode: null });
});

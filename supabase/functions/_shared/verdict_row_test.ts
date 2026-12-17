// A verdict row that does not get written has to leave a trace somewhere else.
//
// supabase-js resolves with `{ error }` instead of throwing, so the failure this code exists for is a
// resolved value, not an exception. These tests hand it exactly that value.

import { recordReviewerVerdict } from "./verdict_row.ts";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("a row that is written reports recorded and says nothing elsewhere", async () => {
  const failures: string[] = [];
  const outcome = await recordReviewerVerdict(
    async () => ({ error: null }),
    (message) => {
      failures.push(message);
    },
  );
  check(outcome.recorded === true, "a successful insert was reported as a failure");
  check(outcome.error === null, "a successful insert carried an error");
  check(failures.length === 0, "a successful insert reported a failure: " + failures.join(","));
});

Deno.test("an insert that resolves with an error is a failure, not a success", async () => {
  const failures: string[] = [];
  const outcome = await recordReviewerVerdict(
    async () => ({ error: { message: "permission denied for table tool_execution_logs" } }),
    (message) => {
      failures.push(message);
    },
  );
  check(outcome.recorded === false, "an insert that returned an error was reported as recorded");
  check(outcome.error === "permission denied for table tool_execution_logs", "the error was not carried back");
  check(failures.length === 1, "the failure was not reported to the other sink: " + failures.join(","));
});

Deno.test("an insert that throws is reported the same way", async () => {
  const failures: string[] = [];
  const outcome = await recordReviewerVerdict(
    () => {
      throw new Error("network down");
    },
    (message) => {
      failures.push(message);
    },
  );
  check(outcome.recorded === false, "a thrown insert was reported as recorded");
  check(failures.join(",") === "network down", "the thrown message did not reach the other sink: " + failures.join(","));
});

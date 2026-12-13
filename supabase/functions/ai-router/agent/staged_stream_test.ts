// supabase/functions/ai-router/agent/staged_stream_test.ts
//
// Row 3: the staged turn answers at the end, so the person used to see nothing for up to 45 seconds.
// These tests are about the wire: what arrives first, and in what order.

import { stagedStreamResponse, sseEvents, WORKING_LINE } from "./staged_stream.ts";
import { STAGED_TURN_ERROR } from "./staged_flag.ts";
import { failureSentenceFor } from "../../_shared/turn_failure.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

Deno.test("row 3: the stream opens with a working line before the turn runs", async () => {
  let ranAt = 0;
  const response = stagedStreamResponse<{ text: string }>({
    run: async () => {
      ranAt = 1;
      return { text: "الإجابة" };
    },
    finish: async (outcome) => ({ text: outcome.text, info: { staged_loop: true } }),
  });
  const body = await response.text();
  const events = sseEvents(body);
  check(ranAt === 1, "the turn never ran");
  check(events.length === 3, `expected three events, got ${events.length}: ${body}`);
  check(events[0].task === WORKING_LINE && events[0].status === "running", `the first event is not the working line: ${JSON.stringify(events[0])}`);
  check(events[1].chunk === "الإجابة", `the answer did not follow the working line: ${JSON.stringify(events[1])}`);
  check(events[2].done === true, "the stream did not close with done");
});

Deno.test("row 3: the working line is Egyptian and names no stage, tool or model", async () => {
  check(WORKING_LINE.trim().length > 0, "the working line is empty");
  check(!/[A-Za-z]/.test(WORKING_LINE), `the working line carries Latin text: ${WORKING_LINE}`);
  check(!/(plan|report|understand|act|verify|model|tool|step|provider)/i.test(WORKING_LINE), "the working line names machinery");
});

Deno.test("row 3: the answer carries the turn's own info and the closing event repeats it", async () => {
  const response = stagedStreamResponse<{ text: string }>({
    run: async () => ({ text: "تمام" }),
    finish: async (outcome) => ({ text: outcome.text, info: { staged_status: "answered", staged_model_calls: 3 } }),
  });
  const events = sseEvents(await response.text());
  const chunk = events.find((event) => event.chunk !== undefined);
  const done = events.find((event) => event.done === true);
  check(chunk?.staged_status === "answered", `the answer lost the turn's info: ${JSON.stringify(chunk)}`);
  check(done?.staged_status === "answered", `the closing event lost the turn's info: ${JSON.stringify(done)}`);
});

Deno.test("row 3: a turn that fails after the stream opened sends the one sentence and closes", async () => {
  const response = stagedStreamResponse<{ text: string }>({
    run: async () => { throw new Error("billing blew up"); },
    finish: async (outcome) => ({ text: outcome.text, info: {} }),
  });
  const events = sseEvents(await response.text());
  const last = events[events.length - 1];
  check(events[0].status === "running", "the stream did not open with the working line");
  check(last.error === failureSentenceFor("stream_error"), `the failure did not send the stream sentence: ${JSON.stringify(last)}`);
  check(last.code === "stream_error", `the failure lost its code: ${JSON.stringify(last)}`);
  check(last.done === true, "a failed stream did not close");
});

Deno.test("row 3: a turn that produces nothing closes the stream without an empty answer", async () => {
  const response = stagedStreamResponse<{ text: string }>({
    run: async () => null,
    finish: async (outcome) => ({ text: outcome.text, info: {} }),
  });
  const events = sseEvents(await response.text());
  check(events.length === 2, `expected the working line and done, got ${JSON.stringify(events)}`);
  check(events.every((event) => event.chunk === undefined), "an empty answer was sent as a chunk");
  check(events[1].done === true, "the stream did not close");
});

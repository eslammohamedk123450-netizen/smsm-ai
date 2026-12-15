// supabase/functions/ai-router/agent/staged_stream_wiring_test.ts
//
// The module is tested next to it. This file is about the wiring, the same way loop_wiring_test.ts is:
// the router cannot be run in a test, so the only way to know the stream is the path a streamed turn
// takes is to read the path.
//
// Row 3's defect was not a missing sentence, it was a response built after the work: a correct stream
// module that the router never uses would leave the 45 seconds of nothing exactly where it was.

const ROUTER = new URL("../index.ts", import.meta.url);

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

Deno.test("row 3: a streamed staged turn opens the stream before the turn runs", async () => {
  const text = await Deno.readTextFile(ROUTER);
  const streamed = text.indexOf("stagedStreamResponse({ run: runStagedTurn, finish: finishStagedTurn, req })");
  const unstreamed = text.indexOf("const staged = await runStagedTurn();");
  check(streamed > 0, "the staged turn never goes through the stream module");
  check(unstreamed > 0, "the unstreamed staged path is gone");
  check(streamed < unstreamed, "the stream branch is after the run, so the stream opens after the work");
});

Deno.test("row 3: the staged turn no longer answers with one text event at the end", async () => {
  const text = await Deno.readTextFile(ROUTER);
  check(!text.includes("sseTextResponse(staged.text"), "the staged turn still sends one text event at the end");
});

Deno.test("row 3: the streamed turn still stores the answer and closes the request row", async () => {
  const text = await Deno.readTextFile(ROUTER);
  const finish = text.slice(text.indexOf("const finishStagedTurn"), text.indexOf("if (body.stream === true) return stagedStreamResponse"));
  check(finish.includes("persistAssistantText("), "the streamed turn no longer stores its answer");
  check(finish.includes("finishAiRequest("), "the streamed turn no longer closes its request row");
  // The cause row is still written, one layer down: a failed staged turn goes through pressureAnswer()
  // with its step and reason, and that is the one writer for turn failures since 14 Dec. The old direct
  // recordTurnFailure() call in this function is what the consolidation removed.
  check(finish.includes("pressureAnswer({"), "a failed streamed turn no longer goes through the failure writer");
  check(finish.includes('reason: "staged_turn_error"'), "a failed streamed turn leaves no reason code");
});

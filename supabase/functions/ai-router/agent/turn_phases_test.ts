// The turn clock: it measures, it never invents, and it adds nothing to the turn.
import { assert, assertEquals } from "jsr:@std/assert";
import { createTurnClock } from "./turn_phases.ts";

Deno.test("a mark is the milliseconds since arrival, and the first mark wins", () => {
  let now = 1_000;
  const clock = createTurnClock(now);
  const realNow = Date.now;
  Date.now = () => now;
  try {
    now = 1_250;
    clock.mark("claim");
    now = 9_999;
    clock.mark("claim");
    now = 5_000;
    clock.mark("context");
    assertEquals(clock.summary(), { claim: 250, context: 4_000 });
  } finally {
    Date.now = realNow;
  }
});

Deno.test("a phase the path never reached is absent, not zero", () => {
  const clock = createTurnClock(Date.now());
  assertEquals(clock.summary(), {});
  clock.mark("finish");
  assert(!("order" in clock.summary()), "an unreached phase is not reported as zero");
});

Deno.test("every value is a whole number of milliseconds, never negative", () => {
  const clock = createTurnClock(Date.now() + 5_000);
  clock.mark("prompt");
  const value = clock.summary().prompt;
  assert(Number.isInteger(value) && value >= 0, `the mark is ${value}`);
});

Deno.test("the timings ride the row the turn already writes, never a second one", async () => {
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  const writes = source.split("turn_timings").length - 1;
  const summaries = source.split("turnClock.summary()").length - 1;
  assertEquals(writes, 1, `turn_timings is written ${writes} times: the instrumentation must add no query to the turn`);
  assertEquals(summaries, 1, `the summary is taken ${summaries} times: one call, inside the write that already happens`);
});

// A cut input has to say how long the input was.
//
// Measured 20 Dec: the live system prompt alone is longer than the old 24000-character cap, so a
// failed turn's recorded input stopped before the part that explained it, and the turn could not be
// examined again. The cap is still a cap; what changed is where it sits and what the marker says.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { loggableModelInput, MODEL_INPUT_LOG_LIMIT } from "./attempt_health.ts";

Deno.test("the cap is above the live prompt", () => {
  assert(MODEL_INPUT_LOG_LIMIT >= 60000, `the cap is ${MODEL_INPUT_LOG_LIMIT}`);
});

Deno.test("a cut input carries the length it really had", () => {
  const system = "س".repeat(MODEL_INPUT_LOG_LIMIT + 5000);
  const out = loggableModelInput({ system });
  assert(out.length < system.length, "nothing was cut");
  const marker = /\[cut at (\d+) of (\d+)\]/u.exec(out);
  assert(marker !== null, `the marker is missing: ${out.slice(-60)}`);
  assertEquals(Number(marker![1]), MODEL_INPUT_LOG_LIMIT);
  assert(Number(marker![2]) > MODEL_INPUT_LOG_LIMIT, `the marker does not carry the real length: ${out.slice(-60)}`);
  assert(Number(marker![2]) >= system.length, "the recorded length is shorter than the input");
});

Deno.test("an input under the cap is recorded whole", () => {
  const out = loggableModelInput({ system: "قصير" });
  assertEquals(out.includes("[cut"), false);
  assertEquals(out.includes("قصير"), true);
});

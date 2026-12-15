// Tests for the per-key output ceilings. The numbers are the measured ones: qwen was refused
// at "Limit 1000, Requested 1421" on tokens per minute while the same planner prompt was
// refused at "Limit 7000, Requested 7072" on input tokens per minute. The point of these tests
// is that the router stops offering a model it cannot ask, and never shrinks the floor to fit.
import { carriesStage, outputBudgetFor, outputCeilingFor, OUTPUT_CEILINGS } from "./model_output_caps.ts";
import { JSON_DECISION_FLOOR, REASONING_FLOOR } from "./reasoning_budget.ts";

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

/** The planner prompt with all 114 tools, as the router's own note records it (3,239 tokens on
 *  a search request). Any real planner prompt is far above qwen's 1,000-token bucket, which is
 *  the whole point: the exact size does not change the verdict. */
const PLANNER_PROMPT_TOKENS = 3_239;

Deno.test("a ceiling is found for both spellings of an identifier", () => {
  assert(outputCeilingFor("qwen/qwen3.8-27b"), "the catalog spelling must match");
  assert(outputCeilingFor("qwen3.8-27b"), "the bare pool-row spelling must match the same row");
  assert(outputCeilingFor("gemini-3.5-flash-lite"), "the pool row has no vendor prefix; the catalog row does");
  assert(outputCeilingFor("google/gemini-3.5-flash-lite"), "and the catalog spelling finds it too");
  assert(outputCeilingFor("deepseek-v4.1-flash:free") === null, "no stated number, no row, no claim");
  assert(outputCeilingFor(null) === null, "no identifier, no claim");
});

Deno.test("qwen cannot carry the planner floor at the prompt we actually send", () => {
  const verdict = carriesStage("qwen/qwen3.8-27b", PLANNER_PROMPT_TOKENS, JSON_DECISION_FLOOR);
  assert(!verdict.carries, "1000 tokens a minute with a 7072-token prompt cannot carry 900 output tokens");
  assert(verdict.budget === 1000 - PLANNER_PROMPT_TOKENS, "the budget is the per-minute allowance minus the prompt");
  assert(/tokens per minute/.test(verdict.reason), `the reason must name the number that decided it: ${verdict.reason}`);
});

Deno.test("qwen carries the same floor once the prompt fits under its allowance", () => {
  const verdict = carriesStage("qwen/qwen3.8-27b", 100, JSON_DECISION_FLOOR);
  assert(verdict.carries, "900 tokens of room carries a 900-token floor exactly");
  assert(verdict.budget === 900, "the allowance minus the prompt is the whole budget");
  const short = carriesStage("qwen/qwen3.8-27b", 50, JSON_DECISION_FLOOR);
  assert(short.carries && short.budget === 950, "a smaller prompt leaves more room");
});

Deno.test("the declared maximum is a ceiling even when the per-minute allowance is large", () => {
  const synthetic = [{ identifier: "vendor/tiny-4k", declaredMaxOutput: 512, source: "synthetic", measuredAt: "test", note: "" }];
  const verdict = carriesStage("tiny-4k", 0, JSON_DECISION_FLOOR, synthetic);
  assert(!verdict.carries, "a 512-token maximum cannot carry a 900-token floor");
  assert(verdict.budget === 512, "the maximum is the budget");
});

Deno.test("a model nobody has measured is not refused on a guess", () => {
  const verdict = carriesStage("some/unmeasured-model", PLANNER_PROMPT_TOKENS, REASONING_FLOOR);
  assert(verdict.carries, "an unstated limit is not evidence of a small one");
  assert(verdict.budget === null, "and it reports no budget rather than inventing one");
  assert(/no ceiling on record/.test(verdict.reason), "the reason says why it was allowed");
});

Deno.test("the per-minute allowance is shared between prompt and completion", () => {
  const bigPrompt = outputBudgetFor("qwen/qwen3.8-27b", 5_000);
  assert(bigPrompt.budget === 1000 - 5000, "the prompt is paid for first, even when it costs more than the allowance");
  const noPrompt = outputBudgetFor("qwen/qwen3.8-27b", 0);
  assert(noPrompt.budget === 1_000, "with no prompt the whole allowance is available");
});

Deno.test("every ceiling row says where its number came from", () => {
  for (const ceiling of OUTPUT_CEILINGS) {
    assert(ceiling.source.length > 20, `${ceiling.identifier} must carry its source`);
    assert(/^\d{4}-\d{2}-\d{2}$/.test(ceiling.measuredAt), `${ceiling.identifier} must carry the date it was read`);
    assert(
      typeof ceiling.declaredMaxOutput === "number" || typeof ceiling.tokensPerMinute === "number",
      `${ceiling.identifier} must state at least one number`,
    );
  }
});

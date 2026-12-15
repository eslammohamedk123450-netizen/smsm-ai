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

Deno.test("the output bucket bounds the completion, not the prompt", () => {
  // The provider's own words: "The request's expected output tokens exceed the enforced limit;
  // reduce max_tokens". So 1,000 output tokens a minute carries a 900-token floor whatever the
  // prompt costs. Treating it as prompt plus completion would have been arithmetic nobody said.
  const verdict = carriesStage("qwen/qwen3.8-27b", PLANNER_PROMPT_TOKENS, JSON_DECISION_FLOOR);
  assert(verdict.carries, "a 900-token floor fits a 1,000-token output bucket");
  assert(verdict.budget === 1_000, "the output bucket is the budget");
});

Deno.test("the input bucket bounds the prompt, and a prompt that does not fit never starts", () => {
  // Measured 2026-12-15: a real planner attempt spent 6,388 input tokens against a 7,000 input
  // ceiling, and the next attempt inside the same minute was refused at 7,072 / 7,398 / 7,625.
  const fits = carriesStage("qwen/qwen3.8-27b", 6_388, JSON_DECISION_FLOOR);
  assert(fits.carries, "6,388 fits under 7,000: one request does start");
  const over = carriesStage("qwen/qwen3.8-27b", 7_072, JSON_DECISION_FLOOR);
  assert(!over.carries, "7,072 does not fit 7,000, and that is the refusal the rows show");
  assert(/input tokens per minute/.test(over.reason), `the reason must name the input bucket: ${over.reason}`);
});

Deno.test("a prompt far under the input bucket carries the floor", () => {
  const verdict = carriesStage("qwen/qwen3.8-27b", 100, JSON_DECISION_FLOOR);
  assert(verdict.carries, "a short prompt fits the input bucket and the floor fits the output bucket");
  assert(verdict.budget === 1_000, "the output bucket is unchanged by a small prompt");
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

Deno.test("the two buckets are reported separately", () => {
  const bigPrompt = outputBudgetFor("qwen/qwen3.8-27b", 6_388);
  assert(bigPrompt.budget === 1_000, "the completion bucket does not shrink because the prompt is large");
  assert(bigPrompt.promptFits === true, "and the prompt still fits the input bucket");
  const tooBig = outputBudgetFor("qwen/qwen3.8-27b", 7_500);
  assert(tooBig.promptFits === false, "a prompt past the input bucket is reported as not fitting");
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

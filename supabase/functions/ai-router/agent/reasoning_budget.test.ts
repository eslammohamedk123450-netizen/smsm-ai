// Tests for the per-class output budget. The numbers are the measured ones: 200 cut
// six rows off mid-thought, 900 let every one of them answer.
import { isReasoningModel, maxTokensForModel, JSON_DECISION_FLOOR, REASONING_FLOOR } from "./reasoning_budget.ts";

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

Deno.test("a reasoning model is recognised by the identifier the provider uses", () => {
  assert(isReasoningModel("openai/gpt-oss-120b"), "gpt-oss-120b burned 266 tokens thinking");
  assert(isReasoningModel("openai/gpt-oss-safeguard-20b"), "safeguard-20b burned 189");
  assert(isReasoningModel("nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free"), "the name says reasoning");
  assert(isReasoningModel("deepseek-v4.1-flash:free"), "the deepseek v4 lane thinks before it answers");
  assert(isReasoningModel("mimo-v2.5:free"), "mimo v2 is the same class");
  assert(!isReasoningModel("gemini-3.5-flash-lite"), "a flash lite answers directly");
  assert(!isReasoningModel("qwen/qwen3.8-27b"), "qwen answered in 35 tokens");
  assert(!isReasoningModel(null), "no identifier, no claim");
});

Deno.test("the budget a broken measurement used is raised to the measured floor", () => {
  assert(maxTokensForModel("gemini-3.5-flash-lite", 200) === JSON_DECISION_FLOOR, "200 is below the floor every row needed");
  assert(maxTokensForModel("openai/gpt-oss-120b", 200) === REASONING_FLOOR, "a reasoning row gets the higher floor");
  assert(maxTokensForModel("openai/gpt-oss-20b", 700) === REASONING_FLOOR, "the 20b is a reasoning row too: at 900 it returned empty with finish_reason length");
  assert(maxTokensForModel("openai/gpt-oss-safeguard-20b", 500) === REASONING_FLOOR, "safeguard is the same family and the same behaviour");
  assert(maxTokensForModel("nvidia/nemotron-3.5-lightning:free", 500) === REASONING_FLOOR, "500 is still too small for a thinking row");
});

Deno.test("a caller asking for more than the floor keeps its own number", () => {
  assert(maxTokensForModel("openai/gpt-oss-120b", 4000) === 4000, "the floor only raises");
  assert(maxTokensForModel("gemini-3.5-flash-lite", 8192) === 8192, "a long answer stays long");
});

Deno.test("a caller that opts out of the floor gets exactly what it asked for", () => {
  assert(maxTokensForModel("openai/gpt-oss-120b", 300, "none") === 300, "the floor is opt-out, not a hidden rewrite");
});

Deno.test("a nonsensical request falls back to the floor instead of sending zero", () => {
  assert(maxTokensForModel("qwen/qwen3.8-27b", 0) === JSON_DECISION_FLOOR, "zero tokens is a broken request, not an answer");
  assert(maxTokensForModel("qwen/qwen3.8-27b", Number.NaN) === JSON_DECISION_FLOOR, "NaN is the same");
});

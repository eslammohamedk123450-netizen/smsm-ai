// supabase/functions/_shared/document_summary_job_models_test.ts
//
// The lane table is the one place a model is decided. This file used to carry APPROVED_MODEL_CHAIN,
// a provider id and a model name pinned in code, and the reviewer asked for it three times before it
// was removed: when that key hit its spending limit the whole product stopped summarising, and a list
// in code cannot move to the next row. The job's own runner already reads the lane table
// (document_summary_runner.ts uses laneComplete), so the chain was dead weight as well as a coupling.
import { assert } from "jsr:@std/assert@1";

const source = await Deno.readTextFile(new URL("./document_summary_job.ts", import.meta.url));

Deno.test("the document job names no provider id", () => {
  // A parameter named providerId is fine; a number pinned to it is not.
  assert(!/providerId\s*:\s*\d/.test(source), "the document job pins a provider id");
});

Deno.test("the document job names no model", () => {
  const slug = /\b(?:gpt-|o[13]-|claude-|gemini-|llama-|mistral-|qwen|deepseek-|grok-|agnes-)/;
  assert(!slug.test(source), "the document job names a model; the lane table decides");
});

Deno.test("there is no second model order in this file", () => {
  assert(!/MODEL_CHAIN|MODEL_ORDER|MODEL_PREFERENCE/.test(source), "a model order is restated in the document job");
});

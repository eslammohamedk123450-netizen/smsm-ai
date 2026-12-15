// supabase/functions/ai-router/agent/native_tool_models.ts
//
// Which models in this account answer a real function definition with a tool call.
//
// The planner now speaks native tool calling, and nothing in this router had ever sent a tools array
// before that: no model here has a recorded answer to "will you call a function". So the answer is
// measured, one call per model, by scripts/probe_tool_calling.ts, and this file is the record of that
// measurement.
//
// It is a table of measurements, not a list of words: each entry is a model identifier and the date
// it refused, and the only way to add one is to run the probe and read its output. A model that
// answers without calling (NO_CALL) is not listed here either - it is kept off the planner's ladder
// entirely, because a turn that answers instead of calling looks completed and is not.

/** Model identifiers the probe measured as refusing native tool calls. */
export const MODELS_WITHOUT_NATIVE_TOOLS: ReadonlyArray<string> = [
  // Filled from the probe run on 2026-12-15. Empty until then, which means every model is given the
  // tool surface and the attempt fails loudly if it cannot take it.
];

/**
 * Whether this model is offered tools in the provider's format.
 *
 * False means the candidate is built the old way: a JSON decision in the prompt, no tools array on
 * the wire. That path is still wired and still tested, which is what makes a refusal a fallback
 * instead of a dead turn.
 */
export function supportsNativeTools(modelIdentifier: string): boolean {
  const id = String(modelIdentifier ?? "").trim();
  if (!id) return false;
  return !MODELS_WITHOUT_NATIVE_TOOLS.some((refused) => refused.toLowerCase() === id.toLowerCase());
}

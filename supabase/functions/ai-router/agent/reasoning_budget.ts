// supabase/functions/ai-router/agent/reasoning_budget.ts
//
// Output token budget by model class.
//
// Measured on 2026-12-10: the same four-part probe scored 0/4 on six rows at
// max_tokens 200 and 4/4 on every one of them at 900. Those rows spend tokens
// thinking before they answer, and the thinking counts against the output budget, so
// a budget sized for the answer alone cuts them off mid-thought and returns nothing.
// That made good models look broken, and it poisoned the measurements taken with the
// small budget.
//
// So the budget is a floor per class, not one global number:
//   * a reasoning model gets at least 1400 output tokens for a JSON decision, because
//     the probe alone spent up to 648 and a real planner prompt thinks longer;
//   * any model gets at least 900 for a JSON decision, because that is the smallest
//     budget at which every measured row produced a complete answer;
//   * a request that asks for more than the floor keeps its own number.

import { outputBudgetFor } from "./model_output_caps.ts";

/** Smallest budget at which every measured row produced a complete answer. */
export const JSON_DECISION_FLOOR = 900;

/** Floor for a model that spends output tokens thinking before it answers. */
export const REASONING_FLOOR = 1400;

/**
 * The reviewer's own budget. It is a whole second reading of the draft plus its evidence and it
 * answers in JSON, so it needs more room than the 900 floor that was sized for a decision.
 * Measured 2026-12-10 on gemini-3.5-flash-lite: 866 of its 900 output tokens spent and no verdict,
 * the stream closing one line before the answer finished. Raising the budget does not excuse the
 * reviewer answering in prose; that stays its own defect and its own row.
 */
export const REVIEWER_BUDGET = 1400;

/**
 * Rows measured burning output tokens before their answer. Matched on the identifier
 * as the providers spell it, so the rule survives a provider adding a version.
 */
const REASONING_PATTERNS: RegExp[] = [
  // Every gpt-oss row is a harmony reasoning model, the 20b included. Measured
  // 2026-12-10 on gpt-oss-20b with a planner-shaped prompt: at 900 it spent all 900
  // tokens thinking and returned empty content with finish_reason length; at 1400 it
  // answered in 668. The 20b was the one gpt-oss row missing from this list, so it was
  // the one getting the 900 floor.
  /gpt-oss/i,
  /reasoning/i,
  /nemotron-3-ultra/i,
  /nemotron-3\.5-lightning/i,
  /muse-ember/i,
  /recursive\/flint/i,
  /deepseek-v4/i,
  /mimo-v2/i,
  /(^|[/-])r1([-.@]|$)/i,
  /thinking/i,
];

export function isReasoningModel(modelIdentifier: string | null | undefined): boolean {
  if (!modelIdentifier) return false;
  return REASONING_PATTERNS.some((pattern) => pattern.test(modelIdentifier));
}

/**
 * The floor for this model's class. Exported because a stage that cannot carry it must not
 * offer the model at all (model_output_caps.ts carriesStage), and that decision needs the
 * same number this budget sends.
 */
export function outputFloorFor(
  modelIdentifier: string | null | undefined,
  floor: "json_decision" | "none" = "json_decision",
): number {
  if (floor === "none") return 0;
  return isReasoningModel(modelIdentifier) ? REASONING_FLOOR : JSON_DECISION_FLOOR;
}

/**
 * The output budget to actually send. `requested` is what the caller worked out; the
 * floor only ever raises it, so a caller asking for more is never cut down.
 *
 * The floor is then clamped to what this key can actually be asked for on this model: a
 * provider's declared maximum completion, or what is left of the key's per-minute token
 * allowance once the prompt is paid for (model_output_caps.ts). The clamp never goes below
 * the floor. A model whose ceiling cannot carry the floor is not clamped into a smaller
 * answer - it is kept out of the stage's pool, because a budget under the floor is the
 * 200-token measurement that returned empty content from six models that were working fine.
 */
export function maxTokensForModel(
  modelIdentifier: string | null | undefined,
  requested: number,
  floor: "json_decision" | "none" = "json_decision",
  promptTokens = 0,
): number {
  const safeRequested = Number.isFinite(requested) && requested > 0 ? Math.floor(requested) : JSON_DECISION_FLOOR;
  if (floor === "none") return safeRequested;
  const minimum = outputFloorFor(modelIdentifier, floor);
  const wanted = Math.max(safeRequested, minimum);
  const { budget } = outputBudgetFor(modelIdentifier, promptTokens);
  if (budget === null || budget < minimum) return wanted;
  return Math.min(wanted, budget);
}

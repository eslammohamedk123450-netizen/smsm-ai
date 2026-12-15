// supabase/functions/ai-router/agent/model_output_caps.ts
//
// What a model can actually be asked to output, on this key, right now.
//
// reasoning_budget.ts sets a floor: 900 output tokens for a JSON decision, 1400 for a model
// that thinks before it answers. The floor is only half of the question. The other half
// belongs to the provider, and it has two parts:
//
//   * the model's own maximum completion size, which the provider publishes in its catalog;
//   * the key's per-minute token allowance for that model, which the prompt and the
//     completion spend from the same bucket.
//
// Two different buckets decide whether a request can start at all. The input bucket bounds the
// prompt: a prompt that does not fit is a request that never starts. The output bucket bounds
// the completion, and a model whose output bucket cannot carry the stage's floor cannot answer
// this stage even with an empty prompt. When either fails, the request is refused before a
// single token is generated. That is what happened to qwen on 2026-12-15: this key's
// requests were refused at "Limit 1000, Requested 1421" on tokens per minute, and planner
// requests from the same lane were refused at "Limit 7000, Requested 7072/7398/7625" on input
// tokens per minute. The model answered the planner fine when measured on 2026-12-10; it was
// our request size that made it unstartable, and it burned a planner attempt per turn finding
// that out.
//
// The verdict for qwen does not hinge on which of those two refusals was the planner: a
// 1,000-token-per-minute bucket cannot carry a 900-token floor next to any real prompt, so
// the prompt would have to be under 100 tokens for the row to be offerable. It is not, and
// will not be.
//
// The rule this module exists to enforce: never lower the floor to fit a model. A model
// whose own ceiling cannot carry the floor leaves that stage's pool and the router tries the
// next one. Clamping the floor down to fit would recreate the 200-token measurement that
// made six good rows look broken in the first place.
//
// Two things this module deliberately does not decide:
//   * a spent daily allowance (nemotron's 50 free requests a day) is a health fact with a
//     clock on it, not a ceiling: the model can carry the floor tomorrow. That stays in
//     ai_model_health and MEASURED_MODELS.exhaustedUntil.
//   * the numbers here are per key, not per model in the abstract. A paid key for the same
//     model can carry what a free key cannot, so every row says where its number came from.

/** One provider or key limit that bounds how much a model can be asked for. */
export interface OutputCeiling {
  /** The identifier as the provider spells it. Matched on its last segment, see matchesModel. */
  identifier: string;
  /** The provider's own maximum completion size for this model. Not a budget: a maximum. */
  declaredMaxOutput?: number;
  /**
   * Output tokens per minute this key may spend on this model. The provider's own refusal
   * says what it counts: "The request's expected output tokens exceed the enforced limit;
   * reduce max_tokens", so this bounds the completion alone, not the prompt.
   */
  tokensPerMinute?: number;
  /** Input tokens per minute, a separate bucket: "on input tokens per minute (ITPM)". */
  inputTokensPerMinute?: number;
  /** The provider's per-day request allowance for this model on this key. Health, not ceiling. */
  requestsPerDay?: number;
  /** Where each number came from, so a later reader can re-check it instead of trusting it. */
  source: string;
  /** When the number was read. A limit is a fact about a moment. */
  measuredAt: string;
  note: string;
}

/**
 * Read 2026-12-15 from the provider catalog (GET openrouter.ai/api/v1/models) and from this
 * key's own refusals. A row exists only where a provider stated the number: no row means no
 * claim, and a model with no row keeps whatever behaviour it has today.
 */
export const OUTPUT_CEILINGS: readonly OutputCeiling[] = [
  {
    identifier: "qwen/qwen3.8-27b",
    declaredMaxOutput: 131_072,
    tokensPerMinute: 1_000,
    inputTokensPerMinute: 7_000,
    source:
      "catalog 2026-12-15: max_completion_tokens 131072. Per minute: this key's own 429 payloads on 2026-12-15, 'Limit 1000, Requested 1421' (tokens per minute) and 'Limit 7000, Requested 7072/7398/7625' (input tokens per minute, on planner requests)",
    measuredAt: "2026-12-15",
    note:
      "The model is not the constraint, the free-tier per-minute bucket is. It answered the planner 5 of 7 times on 2026-12-10 at 315-739ms, and both misses were this same per-minute refusal",
  },
  {
    identifier: "openai/gpt-oss-120b",
    declaredMaxOutput: 117_964,
    tokensPerMinute: 7_000,
    source:
      "catalog 2026-12-15: max_completion_tokens 117964. Per minute: Groq's own TPM for this key, 7000, which is the number behind every 413 on this lane",
    measuredAt: "2026-12-15",
    note: "Also kept out of the planner by mayServeStage's tool-call rule, which is a different reason and stays",
  },
  {
    identifier: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
    declaredMaxOutput: 65_536,
    requestsPerDay: 50,
    source:
      "catalog 2026-12-15: max_completion_tokens 65536. Per day: the 429 payload 'free-models-per-day ... X-RateLimit-Limit 50'",
    measuredAt: "2026-12-15",
    note: "50 requests a day is a clock, not a ceiling: the row can carry the floor, it just runs out",
  },
  {
    identifier: "google/gemini-3.5-flash-lite",
    declaredMaxOutput: 65_536,
    source: "catalog 2026-12-15: max_completion_tokens 65536",
    measuredAt: "2026-12-15",
    note:
      "Declared maximum only. Its 20-a-day family allowance is a health fact, and its empty answers are a separate defect with its own fix",
  },
];

/**
 * Identifiers are written two ways in this codebase: the catalog's "vendor/name" and the
 * pool row's bare name. Compare on the last segment so one ceiling serves both spellings.
 */
function matchesModel(ceilingIdentifier: string, modelIdentifier: string): boolean {
  const tail = (value: string) => value.trim().toLowerCase().split("/").pop() ?? value.trim().toLowerCase();
  return tail(ceilingIdentifier) === tail(modelIdentifier);
}

export function outputCeilingFor(
  identifier: string | null | undefined,
  ceilings: readonly OutputCeiling[] = OUTPUT_CEILINGS,
): OutputCeiling | null {
  if (!identifier) return null;
  return ceilings.find((ceiling) => matchesModel(ceiling.identifier, identifier)) ?? null;
}

/**
 * The largest completion this key can be asked for on this model, given the prompt that is
 * about to be sent. A null budget means no ceiling on record, which is not the same as
 * unlimited: it means nobody has stated a number, so the caller keeps its own.
 */
export function outputBudgetFor(
  identifier: string | null | undefined,
  promptTokens: number,
  ceilings: readonly OutputCeiling[] = OUTPUT_CEILINGS,
): { budget: number | null; boundBy: string; promptFits: boolean | null } {
  const ceiling = outputCeilingFor(identifier, ceilings);
  if (!ceiling) return { budget: null, boundBy: "no ceiling on record", promptFits: null };
  const prompt = Number.isFinite(promptTokens) && promptTokens > 0 ? Math.floor(promptTokens) : 0;
  // The input bucket is a different question: it bounds the prompt, not the completion, and a
  // prompt that does not fit is a request that never starts however small the answer is.
  const promptFits = typeof ceiling.inputTokensPerMinute !== "number" ? null : prompt < ceiling.inputTokensPerMinute;
  let budget = Number.POSITIVE_INFINITY;
  let boundBy = "declared maximum";
  if (typeof ceiling.declaredMaxOutput === "number" && ceiling.declaredMaxOutput < budget) {
    budget = ceiling.declaredMaxOutput;
    boundBy = `declared maximum ${ceiling.declaredMaxOutput}`;
  }
  if (typeof ceiling.tokensPerMinute === "number" && ceiling.tokensPerMinute < budget) {
    // Output only. The provider counts the completion against this bucket and says so.
    budget = ceiling.tokensPerMinute;
    boundBy = `${ceiling.tokensPerMinute} output tokens per minute`;
  }
  return { budget: Number.isFinite(budget) ? budget : null, boundBy, promptFits };
}

export interface CarriesVerdict {
  /** False means this model must not be offered this stage at all. */
  carries: boolean;
  /** The largest completion this key can be asked for, or null when nobody stated a number. */
  budget: number | null;
  /** One line naming the number that decided it, for the log and the report. */
  reason: string;
}

/**
 * Whether a model can be asked for `floor` output tokens on top of a `promptTokens` prompt.
 * A model with no ceiling on record carries the floor: an unstated limit is not evidence of
 * a small one, and refusing every unmeasured row would empty the pool on a guess.
 */
export function carriesStage(
  identifier: string | null | undefined,
  promptTokens: number,
  floor: number,
  ceilings: readonly OutputCeiling[] = OUTPUT_CEILINGS,
): CarriesVerdict {
  const { budget, boundBy, promptFits } = outputBudgetFor(identifier, promptTokens, ceilings);
  if (promptFits === false) {
    const ceiling = outputCeilingFor(identifier, ceilings);
    return {
      carries: false,
      budget,
      reason: `a ${promptTokens}-token prompt does not fit ${ceiling?.inputTokensPerMinute} input tokens per minute`,
    };
  }
  if (budget === null) {
    return {
      carries: true,
      budget: null,
      reason: `${identifier ?? "no model"} has no ceiling on record, so the ${floor}-token floor is not contested`,
    };
  }
  if (budget >= floor) {
    return { carries: true, budget, reason: `${budget} tokens available (${boundBy}) carries the ${floor}-token floor` };
  }
  return { carries: false, budget, reason: `${budget} tokens available (${boundBy}) cannot carry the ${floor}-token floor` };
}

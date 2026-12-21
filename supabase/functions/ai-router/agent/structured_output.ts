// supabase/functions/ai-router/agent/structured_output.ts
//
// Shape enforced by the request, not by an instruction.
//
// Two stages must return a machine-readable decision: the planner and the reviewer. Both used to
// rely on a prompt that asked politely for JSON, and a model that finished cleanly and answered in
// prose cost a whole review call. Measured 2026-12-10: the reviewer returned a sentence with
// finish_reason stop at 227 of its 1400 tokens, and the turn could not tell that apart from a
// stream that had been cut.
//
// So the shape goes into the request. A stage that has a schema asks for it with the provider's own
// structured output. Providers differ: one gateway does not know response_format at all, another
// rejects the schema. The ladder therefore degrades in one direction only, and it never drops the
// candidate:
//
//   json_schema  ->  json_object  ->  none
//
// `none` is the same request this code sent before any of this existed, so a provider with no
// structured output support still gets its attempt. What changes is that a clean finish with the
// wrong shape is now a shape failure the stage can see, instead of a guess.

export type StructuredMode = "json_schema" | "json_object" | "none";

export type ResponseSchema = {
  /** Provider-facing name of the shape. Kept short and stable. */
  name: string;
  schema: Record<string, unknown>;
  /** Strict providers require every property to be listed in `required`. Omitted means the provider decides. */
  strict?: boolean;
};

/**
 * The request shapes to try, in order. Always ends with "none" so a provider that supports neither
 * still gets one plain attempt instead of losing the candidate.
 */
export function structuredOutputModes(jsonMode: boolean | undefined, schema: ResponseSchema | undefined): StructuredMode[] {
  if (schema) return ["json_schema", "json_object", "none"];
  return jsonMode === true ? ["json_object", "none"] : ["none"];
}

/** The `response_format` field for one mode, or null when the mode asks for nothing. */
export function responseFormatFor(mode: StructuredMode, schema?: ResponseSchema): Record<string, unknown> | null {
  if (mode === "json_schema" && schema) {
    return {
      type: "json_schema",
      json_schema: {
        name: schema.name,
        schema: schema.schema,
        ...(schema.strict === undefined ? {} : { strict: schema.strict }),
      },
    };
  }
  if (mode === "json_object") return { type: "json_object" };
  return null;
}

/**
 * Whether a refusal is about the structured output we asked for, which is the only kind of refusal
 * the ladder may answer by asking for less. Any other failure belongs to the candidate.
 */
export function isStructuredOutputRejection(status: number, body: string): boolean {
  if (status !== 400 && status !== 404 && status !== 422) return false;
  return /response_format|json_schema|json_object|json mode|structured output|\bschema\b/i.test(body);
}

/** The reviewer answers with a verdict and a short reason. */
export const REVIEW_VERDICT_SCHEMA: ResponseSchema = {
  name: "review_verdict",
  strict: true,
  schema: {
    type: "object",
    properties: {
      verdict: { type: "string", enum: ["approved", "retry", "rejected"] },
      // Which numbered criterion failed, or "none". The verdict is then computed from this rather than
      // chosen: measured 21 Dec, the same sentence was approved once and refused twice because the
      // reviewer prompt held two rules that both applied and nothing ordered them.
      criterion: { type: "string", enum: ["C1", "C2", "C3", "C4", "C5", "C6", "C7", "none"] },
      feedback: { type: "string" },
    },
    required: ["verdict", "criterion", "feedback"],
    additionalProperties: false,
  },
};

/**
 * The planner answers with one bounded decision: answer, ask, or call one tool. Only `action` is
 * required, because the fields that matter depend on it, so this schema is not strict.
 */
export const AGENT_DECISION_SCHEMA: ResponseSchema = {
  name: "agent_decision",
  strict: false,
  schema: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["respond", "clarify", "tool"] },
      answer: { type: "string" },
      question: { type: "string" },
      tool: { type: "string" },
      input: { type: "object" },
    },
    required: ["action"],
    additionalProperties: false,
  },
};

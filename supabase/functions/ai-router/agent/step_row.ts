// The row a planning step writes about its own decision.
//
// It was built inline in the onDecision callback, which meant the only way to ask "what would this row
// say" was to run a live turn - and on 17 Dec a plant passed a string where the row wanted a list,
// because the assertion read the source text and the source text carried the wrong shape in a comment.
// A row built by a function can be handed a decision and read as an object, so the wiring test asks the
// row instead of the file.
//
// One input, two keys: `matched` and `schemaTools` are the same list under two names, kept because rows
// written before the rename carry `matched`. They are set from one value here so they cannot disagree.

import { routeDecisionRecord, type RouteDecision } from "./capability_door.ts";

export type AgentStepRowInputs = {
  readonly decision: unknown;
  readonly offeredTools: readonly string[];
  /** The tools whose argument schema travelled with the prompt, in the order the prompt listed them. */
  readonly schemaTools: readonly string[];
  /** The length of the schema section in the built prompt, 0 when absent. */
  readonly schemaChars: number;
  readonly routeSource: string;
  /** Why the surface was the size it was: model_unmeasured means offered but the row is missing. */
  readonly gate: unknown;
  readonly route: RouteDecision;
  readonly doorCalls: number;
};

export function agentStepRow(inputs: AgentStepRowInputs): Record<string, unknown> {
  return {
    decision: inputs.decision,
    tools_offered: [...inputs.offeredTools],
    matched: [...inputs.schemaTools],
    schemaTools: [...inputs.schemaTools],
    schemaChars: inputs.schemaChars,
    routeSource: inputs.routeSource,
    gate: inputs.gate,
    route: routeDecisionRecord(inputs.route, { door_calls: inputs.doorCalls }),
  };
}

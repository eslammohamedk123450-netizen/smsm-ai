/**
 * Error codes that mean the model answered but the answer did not fit the Agent
 * protocol. They are not provider or transport failures, so they must never count
 * toward the model health breaker: a parser or prompt problem must not be able to
 * restrict the only planner in the pool.
 */
const PROTOCOL_SLIP_CODES = new Set([
  "invalid_agent_decision",
  "invalid_agent_decision_after_repair",
  "generic_connector_refusal",
  // The reviewer's own parse failure. It was missing from this set, so every unusable review reply
  // was written as an attempt error and then fell through to `recordKeyTrouble`, which puts the
  // provider key on a two-minute unhealthy strike: a format mismatch, not a transport failure, was
  // taking the reviewer's key out of rotation on every bad reply. The count survives in the turn
  // failure cause row, which is where a reviewer's unusable answer belongs.
  "invalid_reviewer_verdict",
]);

export function isProtocolSlip(errorCode: string | null | undefined): boolean {
  return typeof errorCode === "string" && PROTOCOL_SLIP_CODES.has(errorCode);
}

/** True when an attempt outcome should count toward model health restriction. */
export function countsTowardModelHealth(status: string, errorCode: string | null | undefined): boolean {
  if (status !== "error" && status !== "timeout" && status !== "empty") return false;
  return !isProtocolSlip(errorCode);
}

/**
 * The three columns the router's attempt row never carried: which route spoke, and what it cost.
 *
 * Measured on 16 Dec 00:34 EET: 829 of the day's 1184 ai_model_attempt_logs rows were written by
 * this router with route null and both token counts null, while the RPC beside them already
 * accepted p_route, p_prompt_tokens and p_completion_tokens. The turn's cost was not missing from
 * the system - tool_execution_logs holds it per attempt - but the row a cost audit reads said a
 * call happened and nothing about what it spent.
 *
 * A provider that reported no usage stays null, never zero: "not recorded" and "free" are
 * different answers and only one of them is true.
 */
export function attemptCostColumns(attempt: {
  usageReported?: boolean;
  inputTokens?: number | null;
  outputTokens?: number | null;
}): { route: string; promptTokens: number | null; completionTokens: number | null } {
  const reported = attempt.usageReported === true;
  const count = (value: number | null | undefined): number | null => {
    if (!reported) return null;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
    return Math.trunc(value);
  };
  return {
    route: "router",
    promptTokens: count(attempt.inputTokens),
    completionTokens: count(attempt.outputTokens),
  };
}

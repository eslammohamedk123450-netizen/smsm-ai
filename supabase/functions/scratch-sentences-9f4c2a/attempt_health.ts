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

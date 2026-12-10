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
]);

/**
 * The model answered, but the answer carried characters no Arabic reader can
 * read: another script inside the sentence. That is worth counting and
 * repairing, and it is not a provider or transport failure, so it must never
 * restrict the model out of the pool.
 */
const OUTPUT_DEFECT_CODES = new Set([
  "egyptian_script_leak",
]);

export function isProtocolSlip(errorCode: string | null | undefined): boolean {
  return typeof errorCode === "string" && PROTOCOL_SLIP_CODES.has(errorCode);
}

/** True when an attempt outcome should count toward model health restriction. */
export function countsTowardModelHealth(status: string, errorCode: string | null | undefined): boolean {
  if (status !== "error" && status !== "timeout" && status !== "empty") return false;
  if (typeof errorCode === "string" && OUTPUT_DEFECT_CODES.has(errorCode)) return false;
  return !isProtocolSlip(errorCode);
}

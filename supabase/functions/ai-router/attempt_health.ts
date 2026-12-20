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

/**
 * What is sent to the model, for the turn someone will ask "why did this happen?" about.
 *
 * Owner's spec, 18 Dec: the step note and the body after the guards, only for a turn that failed or
 * passed review - not every ordinary success - and seven days is a ceiling, not a later decision. The
 * columns already exist on ai_model_attempt_logs and the RPC already accepts them; nothing wrote them,
 * so 302 attempts on 17 Dec carried no text at all. Two hours went into a wrong answer that five
 * minutes of input would have explained.
 *
 * The text is capped here rather than in the database: a step note plus a conversation is bounded in
 * practice, and a runaway one must not turn into a megabyte row.
 */
// Raised from 24000 on 20 Dec on the owner's instruction: the live system prompt alone is longer than
// the old cap, so a failed turn's input was cut before the part that explained it and the turn could
// not be examined again. The cap stays a cap - a runaway input must not become a megabyte row - but it
// now sits above the real size, and the marker carries the length the input actually had.
export const MODEL_INPUT_LOG_LIMIT = 60000;

export function loggableModelInput(parts: {
  system?: string | null;
  messages?: ReadonlyArray<{ role: string; content: string }>;
  stepNote?: readonly string[] | null;
}): string {
  const sections: string[] = [];
  if (parts.system && parts.system.trim()) sections.push(`## system\n${parts.system.trim()}`);
  const messages = (parts.messages ?? []).filter((message) => String(message.content ?? "").trim().length > 0);
  if (messages.length > 0) {
    sections.push(`## messages\n${messages.map((message) => `${message.role}: ${message.content}`).join("\n")}`);
  }
  const note = (parts.stepNote ?? []).filter((line) => String(line ?? "").trim().length > 0);
  if (note.length > 0) sections.push(`## step note\n${note.join("\n")}`);
  const text = sections.join("\n\n");
  return text.length > MODEL_INPUT_LOG_LIMIT ? `${text.slice(0, MODEL_INPUT_LOG_LIMIT)}\n…[cut at ${MODEL_INPUT_LOG_LIMIT} of ${text.length}]` : text;
}

/**
 * Whether this turn's input is worth keeping.
 *
 * A turn that failed is kept because it is the one someone will read. A turn that passed review is
 * kept because the reviewer's verdict is a claim about the input, and the input is what makes the
 * claim checkable. An ordinary success that no reviewer looked at is not kept: the point is the turns
 * with a question attached, and seven days of every conversation is the archive the owner ruled out.
 */
export function shouldKeepModelInput(input: { failed: boolean; reviewed: boolean }): boolean {
  return input.failed || input.reviewed;
}

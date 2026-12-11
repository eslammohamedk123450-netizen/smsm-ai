export type ExecutionMode = "chat" | "agent";
export type RequestedExecutionMode = ExecutionMode | "auto" | undefined;
export type ClassifiedIntent = "chat" | "simple_task" | "complex_task";

export interface ExecutionModeDecisionInput {
  requestedMode: RequestedExecutionMode;
  intent: ClassifiedIntent;
  hasConnectorRequest: boolean;
  hasAttachments: boolean;
  requiresLiveSearch: boolean;
  internalBrainCall: boolean;
  /** The message asks for work a skill, a file or a connector has to do. */
  needsSkillWork?: boolean;
}

/**
 * Resolve the one execution path for a request.
 * Legacy/missing mode remains Agent-compatible. Auto mode uses direct chat for
 * conversational and single-reply requests, while tool, attachment, research,
 * and compound work stays under the Agent orchestrator.
 */
export function resolveExecutionMode(input: ExecutionModeDecisionInput): ExecutionMode {
  if (input.requestedMode === "chat") return "chat";
  if (input.requestedMode !== "auto") return "agent";
  if (input.internalBrainCall) return "agent";
  if (input.hasConnectorRequest || input.hasAttachments || input.requiresLiveSearch) return "agent";
  return input.intent === "complex_task" ? "agent" : "chat";
}

export interface PublicExecutionModeInput {
  requestedMode: RequestedExecutionMode;
  hasConnectorRequest: boolean;
  requiresLiveSearch: boolean;
  /**
   * The message asks for work a skill, a file or a connector has to do (see _shared/tool_need.ts).
   *
   * Without this the public path entered Agent mode only for a connected-app action or a live
   * search, so "توليد صور" and "اعمل لي ملف وورد" stayed on the direct path, where no skill is
   * offered, and came back as words saying it could not be done.
   */
  needsSkillWork?: boolean;
}

/**
 * Resolve the execution path for a request that arrived on the public endpoint.
 * Public traffic enters Agent mode only when the request actually needs a tool,
 * which today means a connected-app action. An explicit chat request always
 * stays chat, and a client cannot force Agent mode without a tool need.
 */
export function resolvePublicExecutionMode(input: PublicExecutionModeInput): ExecutionMode {
  if (input.requestedMode === "chat") return "chat";
  // An explicit agent request is honoured whatever the triggers say: the caller is
  // asking for the tool loop, which is how the registered skills are reachable.
  // "auto" and a missing mode keep the tool gate below unchanged.
  if (input.requestedMode === "agent") return "agent";
  return input.hasConnectorRequest || input.requiresLiveSearch || input.needsSkillWork === true
    ? "agent"
    : "chat";
}

/**
 * Resolve the execution path for every request the router serves. Internal
 * Brain workers keep the full Agent-capable decision; public requests get the
 * tool-gated public decision.
 */
export function resolveRequestExecutionMode(input: ExecutionModeDecisionInput): ExecutionMode {
  if (input.internalBrainCall) return resolveExecutionMode(input);
  return resolvePublicExecutionMode({
    requestedMode: input.requestedMode,
    hasConnectorRequest: input.hasConnectorRequest,
    requiresLiveSearch: input.requiresLiveSearch,
    needsSkillWork: input.needsSkillWork,
  });
}

import { resolveExecutionMode, resolvePublicExecutionMode, resolveRequestExecutionMode } from "./execution_mode.ts";

const base = {
  requestedMode: "auto" as const,
  intent: "chat" as const,
  hasConnectorRequest: false,
  hasAttachments: false,
  requiresLiveSearch: false,
  internalBrainCall: false,
};

Deno.test("auto mode routes conversational and single-reply requests directly", () => {
  if (resolveExecutionMode(base) !== "chat") throw new Error("chat intent should use direct chat");
  if (resolveExecutionMode({ ...base, intent: "simple_task" }) !== "chat") throw new Error("single-reply task should use direct chat");
});

Deno.test("auto mode retains Agent for complex, tool, attachment, and live-search work", () => {
  const cases = [
    { ...base, intent: "complex_task" as const },
    { ...base, hasConnectorRequest: true },
    { ...base, hasAttachments: true },
    { ...base, requiresLiveSearch: true },
    { ...base, internalBrainCall: true },
  ];
  for (const input of cases) {
    if (resolveExecutionMode(input) !== "agent") throw new Error("complex or tool-backed work must use Agent");
  }
});

Deno.test("explicit and legacy modes remain backward compatible", () => {
  if (resolveExecutionMode({ ...base, requestedMode: "chat" }) !== "chat") throw new Error("explicit chat must remain chat");
  if (resolveExecutionMode({ ...base, requestedMode: "agent" }) !== "agent") throw new Error("explicit agent must remain agent");
  if (resolveExecutionMode({ ...base, requestedMode: undefined }) !== "agent") throw new Error("legacy requests must remain Agent-compatible");
});

Deno.test("a public request that needs a tool reaches the Agent loop", () => {
  const toolNeed = { ...base, hasConnectorRequest: true };
  if (resolveRequestExecutionMode(toolNeed) !== "agent") throw new Error("a public tool request must reach Agent mode");
  if (resolveRequestExecutionMode({ ...toolNeed, requestedMode: undefined }) !== "agent") {
    throw new Error("a legacy public tool request must reach Agent mode");
  }
  if (resolvePublicExecutionMode({ requestedMode: "auto", hasConnectorRequest: true, requiresLiveSearch: false }) !== "agent") {
    throw new Error("the public decision must open Agent mode for a tool need");
  }
});

Deno.test("a public live-search request reaches the Agent loop", () => {
  if (resolveRequestExecutionMode({ ...base, requiresLiveSearch: true }) !== "agent") {
    throw new Error("a public live-search request must reach Agent mode");
  }
  if (resolvePublicExecutionMode({ requestedMode: "auto", hasConnectorRequest: false, requiresLiveSearch: true }) !== "agent") {
    throw new Error("the public decision must open Agent mode for a live-search request");
  }
});

Deno.test("a public plain chat request stays on direct chat", () => {
  const plain = [
    base,
    { ...base, intent: "simple_task" as const },
    { ...base, intent: "complex_task" as const },
    { ...base, hasAttachments: true },
    { ...base, requestedMode: undefined },
  ];
  for (const input of plain) {
    if (resolveRequestExecutionMode(input) !== "chat") {
      throw new Error("public conversation without a tool need must stay direct chat");
    }
  }
});

Deno.test("an explicit public Agent request is honoured without a tool need", () => {
  if (resolveRequestExecutionMode({ ...base, requestedMode: "agent" }) !== "agent") {
    throw new Error("an explicit Agent request must use Agent mode even without a detected tool need");
  }
  if (resolvePublicExecutionMode({ requestedMode: "agent", hasConnectorRequest: false, requiresLiveSearch: false }) !== "agent") {
    throw new Error("the public decision must honour an explicit Agent request");
  }
  if (resolveRequestExecutionMode({ ...base, requestedMode: "agent", hasConnectorRequest: true }) !== "agent") {
    throw new Error("an explicit Agent request with a tool need must use Agent");
  }
});

Deno.test("auto mode keeps the public tool gate exactly as before", () => {
  if (resolvePublicExecutionMode({ requestedMode: "auto", hasConnectorRequest: false, requiresLiveSearch: false }) !== "chat") {
    throw new Error("auto without a tool need must stay direct chat");
  }
  if (resolvePublicExecutionMode({ requestedMode: "auto", hasConnectorRequest: false, requiresLiveSearch: true }) !== "agent") {
    throw new Error("auto with a live-search need must use Agent mode");
  }
  if (resolvePublicExecutionMode({ requestedMode: "auto", hasConnectorRequest: true, requiresLiveSearch: false }) !== "agent") {
    throw new Error("auto with a connector need must use Agent mode");
  }
});

Deno.test("an explicit chat request stays chat even when a tool or live search is requested", () => {
  if (resolveRequestExecutionMode({ ...base, requestedMode: "chat", hasConnectorRequest: true }) !== "chat") {
    throw new Error("explicit chat must win over a detected tool need");
  }
  if (resolveRequestExecutionMode({ ...base, requestedMode: "chat", requiresLiveSearch: true }) !== "chat") {
    throw new Error("explicit chat must win over a live-search need");
  }
});

Deno.test("the internal Brain worker keeps its Agent path", () => {
  if (resolveRequestExecutionMode({ ...base, internalBrainCall: true }) !== "agent") {
    throw new Error("internal Brain work must keep Agent mode");
  }
  if (resolveRequestExecutionMode({ ...base, internalBrainCall: true, intent: "complex_task" }) !== "agent") {
    throw new Error("internal Brain complex work must keep Agent mode");
  }
  if (resolveRequestExecutionMode({ ...base, internalBrainCall: true, requestedMode: "chat" }) !== "chat") {
    throw new Error("an internal Brain worker that asks for chat must stay chat");
  }
});

Deno.test("a request for a recording is answered in chat, whatever else is true", () => {
  const base = {
    requestedMode: "auto" as const,
    intent: "simple_task" as const,
    hasConnectorRequest: true,
    hasAttachments: false,
    requiresLiveSearch: false,
    internalBrainCall: false,
    needsSkillWork: true,
  };
  // On 13 Dec «ابعتيلي صوت» went to the tool loop, the loop failed, and the failure was spoken.
  if (resolveExecutionMode({ ...base, voiceRequest: true }) !== "chat") {
    throw new Error("a voice request must not open the tool loop");
  }
  if (resolveRequestExecutionMode({ ...base, voiceRequest: true }) !== "chat") {
    throw new Error("the public path must agree with the internal one");
  }
  // And it does not change anything for an ordinary request.
  if (resolveExecutionMode({ ...base, voiceRequest: false }) !== "agent") {
    throw new Error("a request that needs a skill still runs as a task");
  }
});
Deno.test("execution_mode: skill work on a public request enters the agent path", () => {
  // Chat is the only surface, so a request that needs a skill, a file or a
  // connector runs the tool loop even when the client sent no mode at all.
  if (resolvePublicExecutionMode({ requestedMode: "auto", hasConnectorRequest: false, requiresLiveSearch: false, needsSkillWork: true }) !== "agent") {
    throw new Error("skill work should enter the agent path");
  }
  if (resolvePublicExecutionMode({ requestedMode: undefined, hasConnectorRequest: false, requiresLiveSearch: false, needsSkillWork: true }) !== "agent") {
    throw new Error("skill work with no mode should enter the agent path");
  }
  if (resolveRequestExecutionMode({ requestedMode: "auto", intent: "chat", hasConnectorRequest: false, hasAttachments: false, requiresLiveSearch: false, internalBrainCall: false, needsSkillWork: true }) !== "agent") {
    throw new Error("resolveRequestExecutionMode should pass skill work through to the public gate");
  }
  if (resolvePublicExecutionMode({ requestedMode: "auto", hasConnectorRequest: false, requiresLiveSearch: false, needsSkillWork: false }) !== "chat") {
    throw new Error("a question with no tool need should stay direct");
  }
});

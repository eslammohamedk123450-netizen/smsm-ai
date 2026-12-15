// supabase/functions/ai-router/agent/native_tools.ts
//
// The planner's tools, in the provider's own format.
//
// The planner used to be handed its tools as text: one line per tool in the system prompt, and a
// decision format of our own ({action:"tool",tool,input}) that the model had to write by hand. It
// chose the right tool and left the input empty, our validator refused the call, and the turn ended
// in a sentence nobody wrote. Measured 14-15 Dec: a price question and a picture request both died
// that way.
//
// A tool that arrives as a real function definition cannot be chosen without its arguments: the
// provider's own tool-calling machinery fills the schema, and an argument object that does not match
// is the provider's failure, not ours to guess at. So this module is the whole translation layer:
//
//   * the surface, as OpenAI-compatible function definitions (name, description, parameters);
//   * a collector that reassembles a streamed tool call from its fragments;
//   * one function that turns the provider's call back into the decision the loop already speaks.
//
// The loop is unchanged. That is deliberate: the decision shape stays the contract between the
// planner and the loop, and what changes is only who writes it - the provider instead of the model's
// own JSON. Nothing downstream has to know which way it arrived.

import type { AgentDecision, AgentTool } from "./orchestrator.ts";

/** One tool, as an OpenAI-compatible provider expects it. */
export interface NativeToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

/**
 * The tool surface, in the provider's format.
 *
 * A tool with no declared fields still gets an object schema, because a provider that is told
 * "parameters: {}" treats it as free-form and a provider that is told nothing at all may refuse the
 * definition outright. The empty object is the honest shape for a read that takes no arguments.
 */
/**
 * A tool name as a provider will accept it.
 *
 * This is a wire constraint, not a preference. Some providers validate the function name against
 * [a-zA-Z0-9_-] and reject the whole request when it fails - measured 15 Dec on OpenRouter's nemotron
 * family and on deepseek-v4.1-flash, which answered 400 "Function at index 0 has an invalid name:
 * probe.write_note" and looked, to a probe that did not read the message, exactly like five models
 * that refuse to call tools. With the dot replaced, all five called.
 *
 * So the dot is ours and the underscore is theirs: every name keeps its dotted form in the registry,
 * the prompts, the ledger and the code, and only the definition that goes out and the call that comes
 * back pass through here.
 */
export function wireToolName(name: string): string {
  return String(name ?? "").trim().replace(/\./g, "_");
}

/**
 * The real tool name behind a provider's call.
 *
 * The reverse cannot be a regex: media_image_generate could come from media.image_generate or from a
 * tool literally named with underscores, and guessing wrong runs the wrong tool. The map is built from
 * the tools actually offered this turn, so a call only resolves to something the model was shown, and
 * an unknown name comes back unchanged for the loop's own unknown-tool path.
 */
export function realToolNameFromWire(name: string, tools: readonly AgentTool[]): string {
  const wanted = String(name ?? "").trim();
  if (!wanted) return wanted;
  const exact = tools.find((tool) => tool.name === wanted);
  if (exact) return exact.name;
  const byWire = tools.find((tool) => wireToolName(tool.name) === wanted);
  return byWire ? byWire.name : wanted;
}

export function nativeToolDefinitions(tools: readonly AgentTool[]): NativeToolDefinition[] {
  const seen = new Set<string>();
  const definitions: NativeToolDefinition[] = [];
  for (const tool of tools) {
    const name = String(tool.name ?? "").trim();
    if (!name || seen.has(wireToolName(name)) || tool.available === false) continue;
    seen.add(wireToolName(name));
    const schema = tool.inputSchema && typeof tool.inputSchema === "object" ? tool.inputSchema : {};
    const properties = schema.properties && typeof schema.properties === "object" ? schema.properties : {};
    const required = Array.isArray(schema.required) ? schema.required : [];
    definitions.push({
      type: "function",
      function: {
        name: wireToolName(name),
        description: String(tool.description ?? "").trim(),
        parameters: { type: "object", properties, required, additionalProperties: false },
      },
    });
  }
  return definitions;
}

/** The keys a request adds when the stage is offered tools. */
export function nativeToolRequest(tools: readonly AgentTool[]): { tools: NativeToolDefinition[]; tool_choice: "auto" } {
  return { tools: nativeToolDefinitions(tools), tool_choice: "auto" };
}

/** One call the provider asked for, reassembled from the stream. */
export interface NativeToolCall {
  id: string;
  name: string;
  /** The argument JSON exactly as the provider streamed it. Parsed once, in decisionFromNativeCall. */
  arguments: string;
}

interface CallPart {
  id: string;
  name: string;
  arguments: string;
}

/**
 * Reassembles tool calls out of streamed deltas.
 *
 * A provider sends a call in pieces: the id and the name once, then the arguments as string
 * fragments that are only valid JSON when joined. Fragments are keyed by their `index`, because two
 * calls in one response interleave. The same collector reads a non-streamed response, where the
 * whole call arrives in one piece inside `message.tool_calls`.
 */
export class ToolCallAccumulator {
  private parts = new Map<number, CallPart>();

  /** Feed one parsed provider payload. Anything without tool calls is ignored. */
  push(payload: unknown): void {
    const root = asRecord(payload);
    const choices = Array.isArray(root.choices) ? root.choices : [];
    const choice = asRecord(choices[0]);
    const delta = asRecord(choice.delta);
    const message = asRecord(choice.message);
    const raw = Array.isArray(delta.tool_calls)
      ? delta.tool_calls
      : Array.isArray(message.tool_calls)
      ? message.tool_calls
      : Array.isArray(root.tool_calls)
      ? root.tool_calls
      : [];
    for (const entry of raw) {
      const call = asRecord(entry);
      const index = Number.isFinite(Number(call.index)) ? Number(call.index) : this.parts.size;
      const fn = asRecord(call.function);
      const part = this.parts.get(index) ?? { id: "", name: "", arguments: "" };
      const id = typeof call.id === "string" ? call.id : "";
      if (id) part.id = id;
      const name = typeof fn.name === "string" ? fn.name : typeof call.name === "string" ? call.name : "";
      if (name) part.name = name;
      const args = typeof fn.arguments === "string"
        ? fn.arguments
        : typeof call.arguments === "string"
        ? call.arguments
        : "";
      if (args) part.arguments += args;
      this.parts.set(index, part);
    }
  }

  /** The calls so far, in the order the provider indexed them. Incomplete ones are dropped. */
  calls(): NativeToolCall[] {
    return [...this.parts.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, part]) => part)
      .filter((part) => part.name.length > 0)
      .map((part) => ({ id: part.id, name: part.name, arguments: part.arguments }));
  }

  /** True when the provider asked for at least one call. */
  get size(): number {
    return this.calls().length;
  }

  clear(): void {
    this.parts.clear();
  }
}

/**
 * The provider's call, as the decision the loop already speaks.
 *
 * Returns null when the arguments are not a JSON object. That is not a reason to guess: the loop's
 * existing invalid-decision path asks the model again, and a call we half-understood is exactly the
 * kind of plausible-but-wrong step this change exists to remove. An empty string parses as an empty
 * object, which is the honest reading of a tool that declared no fields.
 */
export function decisionFromNativeCall(
  call: NativeToolCall,
  offeredTools: readonly AgentTool[] = [],
): Extract<AgentDecision, { action: "tool" }> | null {
  const name = realToolNameFromWire(String(call.name ?? "").trim(), offeredTools);
  if (!name) return null;
  const raw = String(call.arguments ?? "").trim();
  if (!raw) return { action: "tool", tool: name, input: {} };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  return { action: "tool", tool: name, input: parsed as Record<string, unknown> };
}

/**
 * A response that carries both text and a tool call is a tool call.
 *
 * Measured pattern in this class of model: it writes a line of intent ("تمام، هدور") and then calls
 * the tool. Shipping that line on its own is the "she said she would look and then nothing"
 * failure. The text is a preamble, kept in the conversation for the next step and never the answer.
 */
export function contentIsPreamble(callCount: number): boolean {
  return callCount > 0;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

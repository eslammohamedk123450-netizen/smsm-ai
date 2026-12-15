// supabase/functions/ai-router/agent/provider_retry.ts
//
// One provider failure, handled instead of fatal.
//
// The live run that named this: two gpt-oss-20b attempts in the reviewer stage came back in 582ms
// and 825ms with "Tool choice is none, but model called a tool". That is the serving stack refusing
// its own model's output: the model is a tool-calling format, it emitted a tool call, and the stack
// had tools disallowed.
//
// Our request carries no tools array and no tool_choice at all (the router's body builder sends
// model, messages, temperature, max_tokens, stream and optionally response_format), so there is no
// tools array to remove. What a client can do is state the empty tool surface explicitly on one
// retry, and tell the model in words to answer in plain text. If the stack still refuses, the
// candidate fails and the stage moves to the next model instead of failing the whole stage.

/** The provider's own words for "you offered no tools and the model called one". */
const TOOL_CALL_REFUSED = /tool[_\s-]?choice\s*(?:is|:|=)\s*['"]?none|tool[_\s-]?calls?\b[^.]{0,80}\bnot\s+(?:supported|allowed|enabled)|called a tool/i;

/** Statuses a serving stack uses for a rejected body or an unsupported output shape. */
const REJECTED_STATUSES = new Set([400, 422]);

/** True when this failure is the model calling a tool it was not offered. */
export function isToolCallRejection(status: number, body: string): boolean {
  if (!REJECTED_STATUSES.has(status)) return false;
  return TOOL_CALL_REFUSED.test(body);
}

/** The one line the retry adds: it is a retry, so the instruction has to be explicit. */
export const NO_TOOLS_INSTRUCTION = "Answer in plain text only. No tool is available to you, so do not emit a tool call.";

/** The same messages with the no-tools line appended, exactly once. */
export function withNoToolsInstruction<T extends { role: string; content: unknown }>(messages: T[]): T[] {
  const last = messages[messages.length - 1];
  if (last && typeof last.content === "string" && last.content.includes(NO_TOOLS_INSTRUCTION)) return messages;
  return [...messages, { role: "system", content: NO_TOOLS_INSTRUCTION } as T];
}

/**
 * The keys a retry adds to the request body. An empty list plus an explicit choice is how a client
 * says "there is no tool surface here" in a shape every OpenAI-compatible stack parses.
 */
export function noToolsBody(): { tools: never[]; tool_choice: "none" } {
  return { tools: [], tool_choice: "none" };
}

/**
 * Whether an empty answer earns the one no-tools retry.
 *
 * On 15 Dec, 62 of 78 empty planner attempts finished with finish_reason tool_calls: the model emitted
 * a tool call into a request that offered no tools, the stack answered 200, and the content was empty.
 * That is our request being unanswerable for that model, not the model failing, so the same candidate
 * gets one more ask with the empty surface stated. A timeout, a 429 or a real provider error is not
 * this case and must never be retried here.
 */
export function shouldRetryEmptyAnswer(errorText: string, alreadyRetried: boolean): boolean {
  if (alreadyRetried) return false;
  return errorText.trim() === "provider returned no text";
}

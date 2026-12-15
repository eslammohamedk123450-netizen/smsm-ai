// supabase/functions/ai-router/agent/native_tools_test.ts
//
// The translation layer, tested on the shapes a provider actually sends.
//
// The failures this file is written against, in order of how much they cost:
//   * a streamed call whose arguments arrive in fragments and are joined in the wrong order, which
//     produces plausible JSON with the wrong value in it;
//   * a call chosen with no arguments at all, which is the failure the whole change is about;
//   * a response that carries text and a call, where the text is shipped as the answer and the work
//     never happens.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { ToolCallAccumulator, contentIsPreamble, decisionFromNativeCall, nativeToolDefinitions, nativeToolRequest } from "./native_tools.ts";
import type { AgentTool } from "./orchestrator.ts";

const DOC: AgentTool = {
  name: "document.word",
  description: "يبني ملف Word من عنوان ونص.",
  effect: "read",
  inputSchema: {
    type: "object",
    properties: { title: { type: "string" }, content: { type: "string" } },
    required: ["content"],
  },
  available: true,
};

const NO_ARGS: AgentTool = {
  name: "gmail.list_labels",
  description: "يعرض لابلز الحساب.",
  effect: "read",
  inputSchema: { type: "object", properties: {}, required: [] },
  available: true,
};

Deno.test("a tool becomes the definition a provider expects, with its fields and required list", () => {
  const [definition] = nativeToolDefinitions([DOC]);
  assertEquals(definition.type, "function");
  // The dot is ours; the wire gets an underscore. See wireToolName.
  assertEquals(definition.function.name, "document_word");
  assertEquals(definition.function.description, DOC.description);
  const parameters = definition.function.parameters as { properties: Record<string, unknown>; required: string[] };
  assertEquals(Object.keys(parameters.properties).sort(), ["content", "title"]);
  assertEquals(parameters.required, ["content"]);
});

Deno.test("a tool that takes no arguments still declares an object schema", () => {
  // The empty object is the honest shape: a provider told "parameters: {}" treats the call as
  // free-form, and a definition with no parameters at all is refused by some stacks.
  const [definition] = nativeToolDefinitions([NO_ARGS]);
  const parameters = definition.function.parameters as { type: string; properties: Record<string, unknown>; required: string[] };
  assertEquals(parameters.type, "object");
  assertEquals(Object.keys(parameters.properties), []);
  assertEquals(parameters.required, []);
});

Deno.test("an unavailable tool is not defined, and a duplicate name is defined once", () => {
  const definitions = nativeToolDefinitions([
    DOC,
    { ...DOC },
    { ...NO_ARGS, available: false },
    { ...NO_ARGS, name: "  " },
  ]);
  assertEquals(definitions.map((definition) => definition.function.name), ["document_word"]);
});

Deno.test("the request offers the tools and lets the model choose", () => {
  const request = nativeToolRequest([DOC, NO_ARGS]);
  assertEquals(request.tool_choice, "auto");
  assertEquals(request.tools.length, 2);
});

Deno.test("arguments streamed in fragments are joined in the order they arrived", () => {
  const accumulator = new ToolCallAccumulator();
  accumulator.push({ choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", function: { name: "document.word", arguments: "" } }] } }] });
  accumulator.push({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"title":"ملف",' } }] } }] });
  accumulator.push({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"content":"سطر أول' } }] } }] });
  accumulator.push({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '\\nسطر تاني"}' } }] } }] });
  const calls = accumulator.calls();
  assertEquals(calls.length, 1);
  assertEquals(calls[0].name, "document.word");
  assertEquals(calls[0].id, "call_1");
  assertEquals(JSON.parse(calls[0].arguments), { title: "ملف", content: "سطر أول\nسطر تاني" });
});

Deno.test("two calls in one response do not bleed into each other", () => {
  const accumulator = new ToolCallAccumulator();
  accumulator.push({
    choices: [{
      delta: {
        tool_calls: [
          { index: 0, id: "a", function: { name: "gmail.search", arguments: '{"q":"' } },
          { index: 1, id: "b", function: { name: "calendar.list_events", arguments: '{"range":"' } },
        ],
      },
    }],
  });
  accumulator.push({
    choices: [{
      delta: {
        tool_calls: [
          { index: 0, function: { arguments: 'invoice"}' } },
          { index: 1, function: { arguments: 'tomorrow"}' } },
        ],
      },
    }],
  });
  const calls = accumulator.calls();
  assertEquals(calls.map((call) => call.name), ["gmail.search", "calendar.list_events"]);
  assertEquals(JSON.parse(calls[0].arguments), { q: "invoice" });
  assertEquals(JSON.parse(calls[1].arguments), { range: "tomorrow" });
});

Deno.test("a non-streamed response is read from message.tool_calls", () => {
  const accumulator = new ToolCallAccumulator();
  accumulator.push({ choices: [{ message: { tool_calls: [{ id: "x", function: { name: "gmail.list_labels", arguments: "" } }] } }] });
  const calls = accumulator.calls();
  assertEquals(calls.length, 1);
  assertEquals(calls[0].name, "gmail.list_labels");
});

Deno.test("a payload with no tool calls adds nothing", () => {
  const accumulator = new ToolCallAccumulator();
  accumulator.push({ choices: [{ delta: { content: "تمام" } }] });
  accumulator.push({ error: "rate limited" });
  accumulator.push(null);
  assertEquals(accumulator.size, 0);
  assertEquals(accumulator.calls(), []);
});

Deno.test("the provider's call becomes the decision the loop already speaks", () => {
  assertEquals(decisionFromNativeCall({ id: "a", name: "document.word", arguments: '{"content":"سطر"}' }), {
    action: "tool",
    tool: "document.word",
    input: { content: "سطر" },
  });
  // No arguments at all is an empty object, not a failure: a tool that declares no fields is
  // called with nothing, and that is the whole of its input.
  assertEquals(decisionFromNativeCall({ id: "b", name: "gmail.list_labels", arguments: "" }), {
    action: "tool",
    tool: "gmail.list_labels",
    input: {},
  });
  assertEquals(decisionFromNativeCall({ id: "b", name: "gmail.list_labels", arguments: "   " }), {
    action: "tool",
    tool: "gmail.list_labels",
    input: {},
  });
});

Deno.test("arguments that are not a JSON object are refused rather than guessed at", () => {
  // The loop asks again with a note naming the tool and its fields. Half-understanding a call is
  // the plausible-but-wrong step this change exists to remove.
  assertEquals(decisionFromNativeCall({ id: "a", name: "document.word", arguments: '{"content":' }), null);
  assertEquals(decisionFromNativeCall({ id: "a", name: "document.word", arguments: '["a","b"]' }), null);
  assertEquals(decisionFromNativeCall({ id: "a", name: "document.word", arguments: '"text"' }), null);
  assertEquals(decisionFromNativeCall({ id: "a", name: "", arguments: "{}" }), null);
});

Deno.test("text beside a call is a preamble, not the answer", () => {
  // "تمام، هدور" followed by a call is a call. Shipping the sentence on its own is the failure the
  // owner described: she says she will look, and then nothing happens.
  assert(contentIsPreamble(1));
  assert(contentIsPreamble(2));
  assertEquals(contentIsPreamble(0), false);
});

Deno.test("a provider's underscored name resolves back to the tool we offered", () => {
  // The wire constraint, both directions. The provider answers with the name we sent it; the loop,
  // the ledger and the prompt all keep the dotted one. A name we never offered is left alone so the
  // loop's own unknown-tool path can say so.
  const decision = decisionFromNativeCall(
    { id: "call_1", name: "document_word", arguments: '{"title":"x","content":"y"}' },
    [DOC, NO_ARGS],
  );
  assertEquals(decision?.action, "tool");
  assertEquals(decision?.tool, "document.word");
  // A provider that accepts dots is not changed by the mapping.
  const dotted = decisionFromNativeCall({ id: "call_2", name: "document.word", arguments: "{}" }, [DOC]);
  assertEquals(dotted?.tool, "document.word");
  // And a name we never offered does not get guessed into one.
  const unknown = decisionFromNativeCall({ id: "call_3", name: "nothing_here", arguments: "{}" }, [DOC]);
  assertEquals(unknown?.tool, "nothing_here");
});

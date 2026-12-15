// supabase/functions/ai-router/agent/provider_retry_test.ts
//
// The live failure: two gpt-oss-20b attempts in the reviewer stage, 582ms and 825ms, with
// "Tool choice is none, but model called a tool". Our request carries no tools and no tool_choice,
// so the retry is the client's only lever, and a second refusal must cost one model, not the stage.

import { isToolCallRejection, NO_TOOLS_INSTRUCTION, noToolsBody, withNoToolsInstruction, shouldRetryEmptyAnswer } from "./provider_retry.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

Deno.test("the provider's tool-call refusal is recognised, in the shapes a stack words it", () => {
  const bodies = [
    '{"error":{"message":"Tool choice is none, but model called a tool","type":"invalid_request_error"}}',
    "tool_choice is none, but model called a tool",
    '{"detail":"tool_choice: none is not compatible with the model calling a tool"}',
    "This model called a tool while tools were not allowed.",
  ];
  for (const body of bodies) {
    check(isToolCallRejection(400, body), `not recognised: ${body}`);
  }
  check(isToolCallRejection(422, "Tool choice is none, but model called a tool"), "a 422 was not treated the same as a 400");
});

Deno.test("every other failure keeps its own path", () => {
  check(!isToolCallRejection(400, '{"error":"context length exceeded"}'), "a context-length 400 was treated as a tool-call refusal");
  check(!isToolCallRejection(429, "Tool choice is none, but model called a tool"), "a rate limit was treated as a tool-call refusal");
  check(!isToolCallRejection(500, "upstream error"), "a server error was treated as a tool-call refusal");
  check(!isToolCallRejection(400, '{"error":"response_format is not supported"}'), "the json-mode 400 was swallowed");
});

Deno.test("the retry states the empty tool surface and says it in words, once", () => {
  const body = noToolsBody();
  check(Array.isArray(body.tools) && body.tools.length === 0, "the retry must send an empty tools list");
  check(body.tool_choice === "none", `the retry must state tool_choice none, got ${body.tool_choice}`);

  const messages = [{ role: "system", content: "You are a reviewer." }, { role: "user", content: "review this" }];
  const retried = withNoToolsInstruction(messages);
  check(retried.length === messages.length + 1, "the instruction was not added");
  check(retried[retried.length - 1].content === NO_TOOLS_INSTRUCTION, "the wrong instruction was added");
  check(messages.length === 2, "the original messages were mutated");

  const twice = withNoToolsInstruction(retried);
  check(twice.length === retried.length, "the instruction was added twice");
});

Deno.test("an empty answer earns exactly one no-tools retry, and only an empty answer", () => {
  // 15 Dec: 62 of 78 empty planner attempts finished with finish_reason tool_calls. The model reached
  // for a tool nobody offered, the stack answered 200 with no content, and the turn died with no
  // words. The same candidate is asked once more with the empty surface stated; nothing else is.
  check(shouldRetryEmptyAnswer("provider returned no text", false), "an empty answer earns the retry");
  check(!shouldRetryEmptyAnswer("provider returned no text", true), "one retry, never a loop");
  check(!shouldRetryEmptyAnswer("provider timed out after 25000ms", false), "a timeout is not an empty answer");
  check(!shouldRetryEmptyAnswer("provider_http_429: rate limited", false), "a 429 is not an empty answer");
  check(!shouldRetryEmptyAnswer("", false), "no error text is not an empty answer");
});

import { agentReplyFor, agentReplyIsFailure } from "./agent_reply.ts";
import { FAILURE_SENTENCES, toolFailureSentenceFor } from "../../_shared/turn_failure.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("a turn that stopped after a failed search says the search found nothing, not that the loop went round", () => {
  const reply = agentReplyFor({
    status: "failed",
    reason: "repeated_tool",
    toolFailure: { tool: "web.search", reason: "web_search_empty" },
  });
  assert(reply.includes("مفيش مصدر"), "it must say what the search produced");
  assert(!reply.includes("بعيد نفس الخطوة"), "the loop must not describe itself to him");
  assert(reply !== FAILURE_SENTENCES.repeated_tool, "the loop sentence is not the answer");
  assert(agentReplyIsFailure({ status: "failed", reason: "repeated_tool", toolFailure: { tool: "web.search", reason: "x" } }), "it is still a failure and still owes a cause row");
});

Deno.test("a turn that stopped after a failed read says nothing was read", () => {
  const reply = agentReplyFor({
    status: "failed",
    reason: "repeated_tool",
    toolFailure: { tool: "connected_app.read", reason: "connector_operational_error" },
  });
  assert(reply.includes("ما قدرتش أقرا"), "it must say the read did not happen");
  assert(!reply.includes("بعيد نفس الخطوة"), "no loop talk");
});

Deno.test("a turn that stopped after a failed write never claims the write happened", () => {
  const reply = toolFailureSentenceFor("connected_app.write", "connector_operational_error");
  assert(reply.includes("ما اتنفذتش"), "it must deny the execution");
  assert(!reply.includes("بعيد نفس الخطوة"), "no loop talk");
});

Deno.test("an unknown tool still gets a sentence about the tool, not about the loop", () => {
  const reply = toolFailureSentenceFor("calendar.list_events", "tool_failed");
  assert(reply.includes("ما رجعتش نتيجة"), "it must say the tool produced nothing");
  assert(!reply.includes("بعيد نفس الخطوة"), "no loop talk");
});

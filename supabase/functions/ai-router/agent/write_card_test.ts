// supabase/functions/ai-router/agent/write_card_test.ts
//
// A card with nothing in it is not a card.
//
// Measured on 14 Dec: the planner called contributions.add with no arguments, the write branch fell
// back to `decision.input`, and the person was asked to approve an empty form for an action the skill
// had declared a required field for. The executor that refuses an empty field was never reached,
// because the loop stops for approval before it runs anything.

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { missingFieldQuestion, missingRequiredFields, runAgentLoop, type AgentTool } from "./orchestrator.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const CONTRIBUTION_TOOL: AgentTool = {
  name: "contributions.add",
  description: "ساهم بلينك: يقرا لينك GitHub فيه مهارة ويحفظها مسودة.",
  effect: "write",
  requiresApproval: true,
  available: true,
  inputSchema: {
    type: "object",
    properties: {
      link: { type: "string", description: "اللينك زي ما المستخدم بعته بالظبط، من غير أي تعديل ولا اختصار" },
    },
    required: ["link"],
    additionalProperties: false,
  },
};

Deno.test("an empty required field is found however it arrives", () => {
  assertEquals(missingRequiredFields(CONTRIBUTION_TOOL, {}), ["link"]);
  assertEquals(missingRequiredFields(CONTRIBUTION_TOOL, { link: "" }), ["link"]);
  assertEquals(missingRequiredFields(CONTRIBUTION_TOOL, { link: "   " }), ["link"]);
  assertEquals(missingRequiredFields(CONTRIBUTION_TOOL, { link: null }), ["link"]);
  assertEquals(missingRequiredFields(CONTRIBUTION_TOOL, null), ["link"]);
  assertEquals(missingRequiredFields(CONTRIBUTION_TOOL, { link: "https://github.com/x/y" }), []);
  // A tool that declares nothing required is never held back.
  assertEquals(missingRequiredFields({ ...CONTRIBUTION_TOOL, inputSchema: { type: "object", properties: {} } }, {}), []);
});

Deno.test("the question uses the skill's own words for the field, not its key", () => {
  const question = missingFieldQuestion(CONTRIBUTION_TOOL, ["link"]);
  assert(question.includes("اللينك زي ما المستخدم بعته بالظبط"), question);
  assert(!question.includes("link"), question);
  // A field with no human description still produces a question, never a failure sentence.
  const bare = missingFieldQuestion({ ...CONTRIBUTION_TOOL, inputSchema: { type: "object", properties: {}, required: ["x"] } }, ["x"]);
  assert(bare.includes("التفاصيل الناقصة"), bare);
});

Deno.test("a write called with no arguments is never carded, and ends as a question", async () => {
  const executed: string[] = [];
  const decisions = [
    { action: "tool" as const, tool: "contributions.add", input: {} },
    { action: "tool" as const, tool: "contributions.add", input: {} },
    { action: "respond" as const, answer: "should never be reached" },
  ];
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "ساهم بيه https://github.com/example/repo" }],
    tools: [CONTRIBUTION_TOOL],
    maxSteps: 4,
    confirmedWrite: false,
    plan: async () => decisions.shift() ?? { action: "respond", answer: "done" },
    execute: async (tool: string) => {
      executed.push(tool);
      return { ok: true };
    },
  });
  assertEquals(executed, []);
  assertEquals(result.status, "needs_clarification");
  assert(result.status === "needs_clarification" && result.question.includes("اللينك"), JSON.stringify(result));
  // The step that refused the card is on the record, and it names the field.
  const failed = result.steps.filter((step) => step.status === "failed");
  assert(failed.some((step) => String(step.error ?? "").includes("missing_required_input:link")), JSON.stringify(result.steps));
});

Deno.test("a write with its field filled still stops at the card, and the card carries the argument", async () => {
  const executed: string[] = [];
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "ساهم بيه https://github.com/example/repo" }],
    tools: [CONTRIBUTION_TOOL],
    maxSteps: 3,
    confirmedWrite: false,
    plan: async () => ({ action: "tool", tool: "contributions.add", input: { link: "https://github.com/example/repo" } }),
    execute: async (tool: string) => {
      executed.push(tool);
      return { ok: true };
    },
  });
  assertEquals(result.status, "needs_confirmation");
  assertEquals(executed, []);
  assert(result.status === "needs_confirmation" && result.preview.link === "https://github.com/example/repo", JSON.stringify(result));
});

Deno.test("a write whose validator filled the field is carded with the validator's payload", async () => {
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "ساهم بيه اللينك" }],
    tools: [CONTRIBUTION_TOOL],
    maxSteps: 2,
    confirmedWrite: false,
    plan: async () => ({ action: "tool", tool: "contributions.add", input: { link: " " } }),
    validateWrite: () => ({ ok: true, input: { link: "https://github.com/example/repo" } }),
    execute: async () => ({ ok: true }),
  });
  assertEquals(result.status, "needs_confirmation");
  assert(result.status === "needs_confirmation" && result.preview.link === "https://github.com/example/repo", JSON.stringify(result));
});

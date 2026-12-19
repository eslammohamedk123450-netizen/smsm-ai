// A rule may not name a marker the model can then hand back as evidence.
//
// Measured 19 Dec, the Wikipedia turn: the planner prompt carried «a marker such as NO USABLE SOURCE»,
// the conversation held one user message and no tool row, and the reply said «الأداة رجعت NO USABLE
// SOURCE». The rule that was written to stop a fabricated answer supplied the words for one. The rule
// still says what to do with an empty or unusable result; it no longer spells the marker out, because
// the model reads it from the result when a result exists.

import { assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildPlannerSystemPrompt } from "./planner_prompt.ts";
import type { AgentTool } from "./orchestrator.ts";

const tools: AgentTool[] = [{
  name: "web_search",
  description: "Search the web.",
  inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  effect: "read",
} as unknown as AgentTool];

Deno.test("the planner prompt does not name the unusable-source marker", () => {
  const prompt = buildPlannerSystemPrompt(tools);
  assertEquals(/NO\s+USABLE\s+SOURCE/iu.test(prompt), false);
});

Deno.test("the rule that replaces it is still there", () => {
  const prompt = buildPlannerSystemPrompt(tools);
  assertStringIncludes(prompt, "If it came back empty, or marked as not usable");
  assertStringIncludes(prompt, "Never answer a live-fact question from memory");
});

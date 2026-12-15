// Measures, in characters, the two blocks the planner prompt rebuilds on every
// agent step: the tool schema serialized into the prompt text, and the
// admin-configured guidance blocks. Characters are exact; the token column in the
// doc is a stated chars/4 estimate and is labelled as one.
//
// Run from supabase/functions/ai-router with:
//   node --experimental-strip-types --import /tmp/deno_shim.mjs measure_prompt_overhead.ts
import { buildAgentRoleGuidance } from "./agent/agent_profiles.ts";
import { getAgentTools } from "./agent/tool_registry.ts";

const scenarios: Array<{ name: string; availability: Record<string, boolean> }> = [
  { name: "chat only (no tools available)", availability: {} },
  { name: "web search available", availability: { "web.search": true } },
  {
    name: "search plus connected apps",
    availability: { "web.search": true, "connected_app.read": true, "connected_app.write": true, "connected_app.read_multiple": true },
  },
];

import { readFileSync } from "node:fs";
const rows: Array<{ name: string; planner: string; coordinator: string }> = JSON.parse(
  readFileSync("/tmp/guidance_rows.json", "utf8"),
);

const guidance = rows.map((row) => ({
  role: row.name,
  planner_chars: buildAgentRoleGuidance({ id: row.name, name: row.name, role: "planner", systemPrompt: row.planner, modelFallbackChain: [] }).length,
  coordinator_chars: buildAgentRoleGuidance({ id: row.name, name: row.name, role: "coordinator", systemPrompt: row.coordinator, modelFallbackChain: [] }).length,
}));

const tools = scenarios.map((scenario) => {
  const list = getAgentTools(scenario.availability);
  const json = JSON.stringify(list);
  // The cut: after step 0 the schema is already in the conversation, so later steps
  // name the tools and keep their one-line purpose instead of the whole schema.
  const namesOnly = JSON.stringify(list.map((tool) => ({ name: tool.name, description: tool.description })));
  return {
    scenario: scenario.name,
    tools: list.length,
    tool_names: list.map((tool) => tool.name),
    json_chars: json.length,
    names_only_chars: namesOnly.length,
    saved_per_later_step_chars: json.length - namesOnly.length,
  };
});

// The before/after of cuts 3 and 4, in characters, for one step.
const step0 = tools[0].json_chars + (guidance[0]?.planner_chars ?? 0) + (guidance[0]?.coordinator_chars ?? 0);
const laterStepBefore = step0;
const laterStepAfter = tools[0].names_only_chars;
console.log(JSON.stringify({
  tools,
  guidance,
  cut3_and_cut4: {
    step0_chars: step0,
    later_step_chars_before: laterStepBefore,
    later_step_chars_after: laterStepAfter,
    saved_per_later_step_chars: laterStepBefore - laterStepAfter,
  },
}, null, 1));

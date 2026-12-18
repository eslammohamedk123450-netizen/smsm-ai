import { assertEquals } from "jsr:@std/assert@1";
import type { AgentTool } from "./orchestrator.ts";
import { buildPlannerSchemaStep, matchedTools } from "./planner_prompt.ts";
import { schemaToolsFor } from "./routing_policy.ts";

const schema = { type: "object", properties: { text: { type: "string" } }, required: ["text"] };
const tools: AgentTool[] = [
  { name: "gmail.label_message", description: "إيميل", inputSchema: schema, effect: "write" },
  { name: "gmail.create_draft", description: "ابعت إيميل", inputSchema: schema, effect: "write" },
  { name: "gmail.without_schema", description: "إيميل", effect: "read" },
  { name: "gmail.unavailable", description: "ابعت إيميل", available: false, inputSchema: schema, effect: "write" },
];

function emittedSchemas(system: string): string[] {
  const section = system.split("\nArguments (JSON Schema):\n")[1];
  return section ? section.split("\n").map((line) => line.split(":", 1)[0]) : [];
}

Deno.test("step row names equal the actual routed planner schemas in surface order", () => {
  for (const text of ["ابعت إيميل", "إيميل"]) {
    const schemaMatches = schemaToolsFor(text, tools, "floor", 10, matchedTools);
    const step = buildPlannerSchemaStep(tools, schemaMatches);
    assertEquals(emittedSchemas(step.system), ["gmail.label_message", "gmail.create_draft"]);
    assertEquals(step.matched, emittedSchemas(step.system));
  }
  const none = buildPlannerSchemaStep(tools, schemaToolsFor("ابعتلهم إيميل", tools, "none", 10, matchedTools));
  assertEquals(none.matched, []);
  assertEquals(none.matched, emittedSchemas(none.system));
});

Deno.test("schema selection keeps surface order and never substitutes unoffered matcher names", () => {
  const selected = schemaToolsFor("إيميل", tools, "floor", 10, () => [
    { name: "gmail.create_draft" }, { name: "unoffered" },
    { name: "gmail.create_draft" }, { name: "gmail.label_message" },
  ]);
  assertEquals(selected, [tools[0], tools[1]]);
});

Deno.test("the router consumes both outputs and stores the matched names on the step", async () => {
  const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  assertEquals(source.includes("{ system: plannerSystem, matched: matchedForStep } = buildPlannerSchemaStep("), true);
  assertEquals(source.includes("plannerSchemaTools = matchedForStep;"), true);
  assertEquals(source.includes("matched: plannerSchemaTools"), true);
});

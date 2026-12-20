// The schema shortlist falls back instead of going empty, and the withheld line carries its reason.
//
// Both come from the same live turn on 19 Dec (`fa38b6d2`, «بكام الدولار النهاردة؟»): the planner was
// offered 199 tools, every one of them a name and a line of purpose, and not one with an argument
// schema - `matched: []` - so `web_search` arrived as a word with no fields and the turn answered
// without it. And when a reply cannot be served as written, the person used to get one prepared line
// every time, which reads as an answer and is not one.

import { assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { FALLBACK_SCHEMA_TOOLS, buildPlannerSchemaStep } from "./planner_prompt.ts";
import { withheldText, WITHHELD_LINES } from "./reviewer_claims.ts";
import { getAgentToolRegistry } from "./tool_registry.ts";
import type { AgentTool } from "./orchestrator.ts";

const tool = (name: string, schema: Record<string, unknown> | null): AgentTool =>
  ({
    name,
    description: `${name} purpose`,
    inputSchema: schema ?? {},
    effect: "read",
  }) as unknown as AgentTool;

// The live surface, built from the registry the router actually uses, with the schemas stripped the
// way a database row delivers them. Measured on v577/v578: the tool arrives as a name and a purpose
// and nothing else, which is why a fallback that looked for a schema-carrying tool found nothing.
const surfaceWithoutSchemas = (): AgentTool[] =>
  getAgentToolRegistry().map((entry) => ({ ...entry, inputSchema: {} }) as unknown as AgentTool);

Deno.test("an empty match still carries the general tools, with their schema", () => {
  const { system, matched } = buildPlannerSchemaStep(surfaceWithoutSchemas(), []);
  assertEquals(matched, [...FALLBACK_SCHEMA_TOOLS]);
  assertStringIncludes(system, 'web.search: {"type":"object"');
  assertStringIncludes(system, 'reference.part: {"type":"object"');
});

Deno.test("a schema-less web.search still reaches the prompt with its fields", () => {
  const { system, matched } = buildPlannerSchemaStep(surfaceWithoutSchemas(), []);
  assertEquals(matched.includes("web.search"), true, "web.search did not reach the shortlist");
  assertEquals(system.includes("Arguments (JSON Schema)"), true, "the schema section is still absent from the prompt");
  const line = system.split("\n").find((entry) => entry.startsWith("web.search: ")) ?? "";
  assertEquals(line.includes('"query"'), true, `web_search carries no query field: ${line.slice(0, 120)}`);
});

Deno.test("source none means no family matched, not no schema", async () => {
  // The rule, asserted where it can break: the shortlist for a turn that matched nothing still
  // carries the general tools' schemas, and the module says why in those words.
  const source = await Deno.readTextFile(new URL("./planner_prompt.ts", import.meta.url));
  assertStringIncludes(source, "It does not mean the turn");
  const { system, matched } = buildPlannerSchemaStep(surfaceWithoutSchemas(), []);
  assertEquals(matched.length > 0, true, "a turn whose words opened no family got no schema at all");
  assertStringIncludes(system, "Arguments (JSON Schema)");
});

Deno.test("a match is never widened by the fallback", () => {
  const surface = surfaceWithoutSchemas();
  const one = surface.find((tool) => tool.name === "web.search")!;
  const { matched } = buildPlannerSchemaStep(surface, [{ ...one, inputSchema: { type: "object", properties: { query: {} } } } as AgentTool]);
  assertEquals(matched, ["web.search"]);
});

Deno.test("a fallback tool that is not on the surface is skipped, not invented", () => {
  const only = surfaceWithoutSchemas().filter((tool) => tool.name === "reference.part");
  const { matched } = buildPlannerSchemaStep(only, []);
  assertEquals(matched, ["reference.part"]);
});

Deno.test("the withheld line says what happened, and it is not the same line every time", () => {
  const drafts = [
    "قرأت الصفحة، والدولار 51.75 جنيه.",
    "بحثت ومقدرتش أوصل لسعر النهاردة.",
    "السعر 48.20 جنيه حسب المصري اليوم.",
    "مش لاقي حاجة عن الموضوع ده.",
    "النتيجة كانت 48.20 من المصري اليوم.",
    "الملف فيه ثلاث صفحات.",
  ];
  // The line answers the question: these drafts all belong to price questions, which is the only kind
  // the table answers. A non-price question keeps its own draft (withheld_question_test.ts).
  const priceQuestion = "الدولار بكام النهاردة؟";
  const lines = new Set(drafts.map((draft) => withheldText(draft, priceQuestion)));
  assertEquals(lines.size > 1, true);
  // One draft, one line: a test and a person can both rely on it.
  assertEquals(withheldText(drafts[0], priceQuestion), withheldText(drafts[0], priceQuestion));
  for (const line of lines) {
    assertEquals(WITHHELD_LINES.includes(line), true);
    assertEquals(/reviewer|guard|draft|policy/iu.test(line), false);
    // It reads as an answer, not as a system message: no «جزء», no «أبعته», no «أعيده», and no
    // mention of the machinery that stopped the reply.
    assertEquals(/(جزء|هبعته|أبعته|أعيده|الرد ده|مش هقدر أبعته)/u.test(line), false, `the withheld line reads like machinery: ${line}`);
    assertEquals(/(مش معايا|معنديش|مش هأقولك|مش هألفه)/u.test(line), true, `the withheld line does not read as an answer: ${line}`);
  }
});

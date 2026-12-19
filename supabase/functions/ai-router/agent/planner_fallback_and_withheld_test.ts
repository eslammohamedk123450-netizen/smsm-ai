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
import type { AgentTool } from "./orchestrator.ts";

const tool = (name: string, schema: Record<string, unknown> | null): AgentTool =>
  ({
    name,
    description: `${name} purpose`,
    inputSchema: schema ?? {},
    effect: "read",
  }) as unknown as AgentTool;

const CATALOG: AgentTool[] = [
  tool("web_search", { type: "object", properties: { query: { type: "string" } }, required: ["query"] }),
  tool("document_read", { type: "object", properties: { url: { type: "string" } }, required: ["url"] }),
  tool("calendar_manager", { type: "object", properties: { action: { type: "string" } }, required: ["action"] }),
  tool("memory_search", { type: "object", properties: { query: { type: "string" } }, required: ["query"] }),
];

// The shape the live surface actually had on v577, and the reason the first version of this fallback
// did nothing: the tool arrives from a database row with a name and a purpose and NO schema. A
// fallback that looks for a schema-carrying tool finds nothing here, which is exactly what happened.
const SURFACE_WITHOUT_SCHEMAS: AgentTool[] = [
  tool("web_search", null),
  tool("document_read", null),
  tool("calendar_manager", { type: "object", properties: { action: { type: "string" } }, required: ["action"] }),
];

Deno.test("an empty match still carries the general tools, with their schema", () => {
  const { system, matched } = buildPlannerSchemaStep(CATALOG, []);
  assertEquals(matched, [...FALLBACK_SCHEMA_TOOLS]);
  assertStringIncludes(system, 'web_search: {"type":"object"');
  assertStringIncludes(system, 'document_read: {"type":"object"');
});

Deno.test("a schema-less web_search still reaches the prompt with its fields", () => {
  const { system, matched } = buildPlannerSchemaStep(SURFACE_WITHOUT_SCHEMAS, []);
  assertEquals(matched.includes("web_search"), true, "web_search did not reach the shortlist");
  assertEquals(system.includes("Arguments (JSON Schema)"), true, "the schema section is still absent from the prompt");
  const line = system.split("\n").find((entry) => entry.startsWith("web_search: ")) ?? "";
  assertEquals(line.includes('"query"'), true, `web_search carries no query field: ${line.slice(0, 120)}`);
});

Deno.test("source none means no family matched, not no schema", async () => {
  // The rule, asserted where it can break: the shortlist for a turn that matched nothing still
  // carries the general tools' schemas, and the module says why in those words.
  const source = await Deno.readTextFile(new URL("./planner_prompt.ts", import.meta.url));
  assertStringIncludes(source, "It does not mean the turn");
  const { system, matched } = buildPlannerSchemaStep(SURFACE_WITHOUT_SCHEMAS, []);
  assertEquals(matched.length > 0, true, "a turn whose words opened no family got no schema at all");
  assertStringIncludes(system, "Arguments (JSON Schema)");
});

Deno.test("a match is never widened by the fallback", () => {
  const { matched } = buildPlannerSchemaStep(CATALOG, [CATALOG[2]]);
  assertEquals(matched, ["calendar_manager"]);
});

Deno.test("a fallback tool that is not in the catalog is skipped, not invented", () => {
  const { matched } = buildPlannerSchemaStep([CATALOG[0]], []);
  assertEquals(matched, ["web_search"]);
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
  const lines = new Set(drafts.map(withheldText));
  assertEquals(lines.size > 1, true);
  // One draft, one line: a test and a person can both rely on it.
  assertEquals(withheldText(drafts[0]), withheldText(drafts[0]));
  for (const line of lines) {
    assertEquals(WITHHELD_LINES.includes(line), true);
    assertEquals(/reviewer|guard|draft|policy/iu.test(line), false);
    // It reads as an answer, not as a system message: no «جزء», no «أبعته», no «أعيده», and no
    // mention of the machinery that stopped the reply.
    assertEquals(/(جزء|هبعته|أبعته|أعيده|الرد ده|مش هقدر أبعته)/u.test(line), false, `the withheld line reads like machinery: ${line}`);
    assertEquals(/(مش معايا|معنديش|مش هأقولك|مش هألفه)/u.test(line), true, `the withheld line does not read as an answer: ${line}`);
  }
});

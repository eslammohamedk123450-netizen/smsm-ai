// The schema shortlist is the ten tools whose argument schema travels with the planner prompt.
//
// It is built from a lexical score over the person's words, and a score ties a lot: «صورة» appears in
// reading.ocr, design.image_prompt, content.image_brief and media.image_edit as well as in the tool
// that draws a picture, so the tool that draws a picture fell outside the ten and arrived without its
// `prompt` field. Measured 19 Dec on v574, four phrases, the tool ranked 10, 7, 9 and absent.
//
// What the router already knows and the score does not: the message offered exactly one skill. That is
// a decision, not a tie, so it must survive the cut. Membership only - the shortlist keeps its order.
import { assertEquals } from "jsr:@std/assert@1";
import { buildPlannerSchemaStep, matchedTools, plannerSchemaShortlist } from "./planner_prompt.ts";
import { schemaToolsFor } from "./routing_policy.ts";
import { plannerSkillTools } from "./skill_tools.ts";
import { capabilityDoorTool } from "./capability_door.ts";
import { getAgentToolRegistry } from "./tool_registry.ts";
import { skillAgentTools } from "../skills/registry.ts";

const seen = new Set<string>();
const catalog = [...getAgentToolRegistry(), ...skillAgentTools({})]
  .filter((tool) => !seen.has(tool.name) && (seen.add(tool.name), true));

/** The surface the router offers for one message, in the order it builds it. */
function surfaceFor(message: string) {
  const offered = plannerSkillTools(message).map((tool) => ({
    name: tool.name,
    description: tool.description,
    available: true,
    inputSchema: tool.inputSchema,
  }));
  const moved = new Set(offered.map((tool) => tool.name));
  const door = capabilityDoorTool();
  return [
    ...catalog.filter((tool) => !moved.has(tool.name)).map((tool) => ({
      name: tool.name,
      description: tool.description,
      available: true,
      inputSchema: tool.inputSchema,
    })),
    ...offered,
    { name: door.name, description: door.description, available: true, inputSchema: undefined },
  ];
}

function shortlist(message: string) {
  return plannerSchemaShortlist(message, surfaceFor(message) as never, "floor", 10).map((tool) => tool.name);
}

function baseline(message: string) {
  return schemaToolsFor(message, surfaceFor(message) as never, "floor", 10, (request, all, count) =>
    matchedTools(request, all as never, count)).map((tool) => tool.name);
}

Deno.test("a picture the person described keeps the one skill the router offered", () => {
  // The fourth is the one that was broken: «عايز صورة» is a want, not a make verb, and its sentence is
  // long enough that every tool mentioning «صورة» tied with the tool that draws one.
  for (const message of [
    "اعملي صورة قطة سوداء بتشرب لبن",
    "ارسملي صورة",
    "اعمل لي صورة",
    "عايز صورة لبيت على البحر وقت الغروب",
    "محتاج صورة لقطة بتلعب في الحديقة",
  ]) {
    const names = shortlist(message);
    assertEquals(names.includes("media.image_generate"), true, `${message} lost the picture tool`);
    // Eight tools is every tool that shares a word with «ارسملي صورة»; the shortlist never pads.
    assertEquals(names.length <= 10, true, `${message} grew past the cut`);
  }
});

Deno.test("the picture tool arrives with its prompt field, in the prompt the planner reads", () => {
  const message = "عايز صورة لبيت على البحر وقت الغروب";
  const matches = plannerSchemaShortlist(message, surfaceFor(message) as never, "floor", 10);
  const step = buildPlannerSchemaStep(surfaceFor(message) as never, matches as never);
  const section = step.system.split("\nArguments (JSON Schema):\n")[1] ?? "";
  assertEquals(section.includes('media.image_generate: {"type":"object"'), true, "no schema for the picture tool");
  assertEquals(/"required":\["prompt"\]/.test(section), true, "the schema arrived without prompt marked required");
  assertEquals(step.matched.includes("media.image_generate"), true, "the row does not name the picture tool");
});

Deno.test("several offered skills force nothing into the shortlist", () => {
  // A family offer is not a decision. «اكتبلهم رسالة رسمية» offers ten writing tools; forcing them in
  // would push the whole shortlist out, which is the leakage this rule exists to avoid.
  for (const message of ["اكتبلهم رسالة رسمية", "ابعتلهم إيميل", "احفظلي كلمة السر في الخزنة"]) {
    assertEquals(shortlist(message), baseline(message), message);
  }
});

Deno.test("the cut keeps its size, never repeats a name, and ignores a name the surface lacks", () => {
  const tools = [
    { name: "a.one", description: "widget alpha", available: true },
    { name: "a.two", description: "widget beta", available: true },
    { name: "a.three", description: "widget gamma", available: true },
  ];
  assertEquals(matchedTools("widget", tools, 2, ["a.three"]).map((tool) => tool.name), ["a.one", "a.three"]);
  assertEquals(matchedTools("widget", tools, 2, ["a.two"]).map((tool) => tool.name), ["a.one", "a.two"]);
  assertEquals(matchedTools("widget", tools, 2, ["not.offered"]).map((tool) => tool.name), ["a.one", "a.two"]);
  assertEquals(matchedTools("widget", tools, 3, ["a.one"]).length, 3);
  // A message no route matched still gets nothing, whatever was offered.
  assertEquals(schemaToolsFor("ابعت ايميل", tools, "none", 2, (request, all, count) => matchedTools(request, all, count, ["a.one"])), []);
});

// The schema shortlist is the tools whose argument schema travels with the planner prompt.
//
// It is a lexical score over the person's words, and a score ties a lot: «صورة» appears in
// reading.ocr, design.image_prompt, content.image_brief and media.image_edit as well as in the tool
// that draws a picture. What must never be left to a tie is the door: it is the only route to a skill,
// and its schema carries the menu - every skill id this build can run. So the door is added after the
// matcher rather than scored against it, and this file holds that: whatever the sentence, whatever the
// route, the door arrives with its menu, and a family the door opened is named on the surface with the
// fields its tools require.
import { assertEquals } from "jsr:@std/assert@1";
import { buildPlannerSchemaStep, matchedTools, plannerSchemaShortlist } from "./planner_prompt.ts";
import { schemaToolsFor } from "./routing_policy.ts";
import { capabilityDoorTool } from "./capability_door.ts";
import { familySkillTools } from "./skill_tools.ts";
import { getAgentToolRegistry } from "./tool_registry.ts";
import { skillAgentTools } from "../skills/registry.ts";

const seen = new Set<string>();
const catalog = [...getAgentToolRegistry(), ...skillAgentTools({})]
  .filter((tool) => !seen.has(tool.name) && (seen.add(tool.name), true));

/** The surface the router offers: the catalog, the door, and whatever a door call has opened. */
function surfaceFor(opened: readonly string[] = []) {
  const family = opened.flatMap((name) => familySkillTools(name));
  const taken = new Set(family.map((tool) => tool.name));
  const door = capabilityDoorTool();
  return [
    ...catalog.filter((tool) => !taken.has(tool.name)).map((tool) => ({
      name: tool.name,
      description: tool.description,
      available: true,
      inputSchema: tool.inputSchema,
    })),
    ...family,
    { name: door.name, description: door.description, available: true, inputSchema: door.inputSchema },
  ];
}

const names = (tools: ReadonlyArray<{ name: string }>) => tools.map((tool) => tool.name);

Deno.test("the door's schema travels whatever the sentence and whatever the route", () => {
  for (const message of ["ازيك", "شوف مواعيدي بكرة", "اعمل لي صورة", "الدولار بكام النهاردة", ""]) {
    for (const source of ["none", "door"]) {
      const shortlist = names(plannerSchemaShortlist(message, surfaceFor() as never, source, 10));
      assertEquals(shortlist.includes("capability.open"), true, `${message}/${source} lost the door`);
      // Ten from the matcher plus the door, and never the same name twice.
      assertEquals(shortlist.length <= 11, true, `${message}/${source} grew past the cut plus the door`);
      assertEquals(new Set(shortlist).size, shortlist.length, `${message}/${source} repeated a name`);
    }
  }
});

Deno.test("the door arrives with its skill menu, in the prompt the planner reads", () => {
  const message = "إيه اللي ورايا بكرة؟";
  const matches = plannerSchemaShortlist(message, surfaceFor() as never, "none", 10);
  const step = buildPlannerSchemaStep(surfaceFor() as never, matches as never);
  const section = step.system.split("\nArguments (JSON Schema):\n")[1] ?? "";
  assertEquals(section.includes('capability.open: {"type":"object"'), true, "no schema for the door");
  // The menu is the route: an id missing from it is a skill the model cannot ask for.
  for (const id of ["calendar.list_events", "gmail.search", "document.word", "media.image_generate", "task.create"]) {
    assertEquals(section.includes(`"${id}"`), true, `the menu is missing ${id}`);
  }
  assertEquals(step.matched.includes("capability.open"), true, "the row does not name the door");
});

Deno.test("a family the door opened is named in the prompt the planner reads", () => {
  // The shortlist decides which schemas travel, and it is a word count: «مواعيدي» does not appear in
  // calendar.list_events' own description, so its schema is not guaranteed. What is guaranteed is that
  // the family's tools are named on the surface the planner reads, each with the fields its schema marks
  // required, so a model that picked one can fill it.
  const message = "شوف مواعيدي بكرة";
  const surface = surfaceFor(["calendar"]);
  const shortlist = plannerSchemaShortlist(message, surface as never, "door", 10);
  const step = buildPlannerSchemaStep(surface as never, shortlist as never);
  for (const tool of familySkillTools("calendar")) {
    assertEquals(step.system.includes(`${tool.name} - `), true, `${tool.name} is not named in the prompt`);
  }
  assertEquals(step.system.includes("capability.open"), true, "the door left the prompt when a family arrived");
  assertEquals(names(shortlist).includes("capability.open"), true, "the door left the shortlist when a family arrived");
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
  // A message no route matched still gets nothing from the matcher.
  assertEquals(schemaToolsFor("ابعت ايميل", tools, "none", 2, (request, all, count) => matchedTools(request, all, count, ["a.one"])), []);
});

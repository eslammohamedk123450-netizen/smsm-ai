// The step row is the only place a finished turn can be explained afterwards.
//
// `tools_offered` says what the planner could pick from. It does not say which ten arrived with an
// argument schema, and that set is the one that decides whether a tool the request needed came with
// its fields. Measured 17 Dec: the same five sentences scored 1/5 and then 3/5 for that number,
// because it had to be rebuilt offline from a source that was not the prompt. A number that is only
// rebuilt is a number that disagrees with itself; this test keeps it written down where the turn is.
import { assertEquals } from "jsr:@std/assert@1";

const source = await Deno.readTextFile(new URL("../index.ts", import.meta.url));

Deno.test("the step row records which tools carried an argument schema", () => {
  assertEquals(source.includes("matched: plannerSchemaTools"), true, "the step row no longer writes the schema set");
});

Deno.test("the schema set is the one the prompt was built from, not a second computation", () => {
  const declared = source.indexOf("let plannerSchemaTools: string[] = []");
  const assigned = source.indexOf("plannerSchemaTools = matchedTools(");
  const used = source.indexOf("schemaTools: matchedTools(");
  assertEquals(declared > 0, true, "plannerSchemaTools is not declared in the turn's scope");
  assertEquals(assigned > declared, true, "plannerSchemaTools is never assigned");
  // The assignment sits immediately before the prompt that uses the same computation.
  assertEquals(used > assigned && used - assigned < 400, true, "the recorded set is not the one beside the prompt");
});

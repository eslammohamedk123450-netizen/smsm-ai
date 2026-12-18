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
  // 18 Dec: the shape changed and the property did not. The matcher used to be called twice - once
  // for the row, once beside the prompt - and this test pinned the two-call shape. Now there is one
  // computation (schemaMatches, through schemaToolsFor, which also returns nothing when no route
  // matched) and both the row and the prompt read it. The property is asserted as one source feeding
  // both, and the old second call is forbidden by name.
  const declared = source.indexOf("let plannerSchemaTools: string[] = []");
  const computed = source.indexOf("const schemaMatches = schemaToolsFor(");
  const assigned = source.indexOf("plannerSchemaTools = schemaMatches.map(");
  const used = source.indexOf("schemaTools: schemaMatches");
  assertEquals(declared > 0, true, "plannerSchemaTools is not declared in the turn's scope");
  assertEquals(computed > declared, true, "the schema set is not computed in the turn's scope");
  assertEquals(assigned > computed, true, "the step row does not write the computed set");
  assertEquals(used > computed, true, "the prompt is not built from the computed set");
  assertEquals(source.includes("schemaTools: matchedTools("), false, "the prompt computes its own schema set again");
});

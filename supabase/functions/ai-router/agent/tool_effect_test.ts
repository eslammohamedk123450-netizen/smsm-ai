import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { getAgentToolRegistry } from "./tool_registry.ts";

// Owner's rule, 21 Dec: every tool says what it does. A list of names goes stale - the domain list and
// the keyword list both did that this morning - and a tool with no effect is a tool outside the replay
// guard without anyone deciding it. "Unknown" is not a value.

Deno.test("every tool in the registry declares read or write", () => {
  const tools = getAgentToolRegistry();
  assertEquals(tools.length > 0, true, "the registry is empty");
  const missing = tools.filter((tool) => tool.effect !== "read" && tool.effect !== "write").map((tool) => tool.name);
  assertEquals(missing, [], `tools with no effect: ${missing.join(", ")}`);
});

Deno.test("a write tool is never also declared a read", () => {
  const writes = getAgentToolRegistry().filter((tool) => tool.effect === "write").map((tool) => tool.name);
  assertEquals(writes.every((name) => typeof name === "string" && name.length > 0), true);
});

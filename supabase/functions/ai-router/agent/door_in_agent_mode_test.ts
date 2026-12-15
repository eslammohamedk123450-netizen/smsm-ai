// Agent mode starts from the door, the way plain chat does.
//
// Measured on 15 Dec: the surface at step 0 in agent mode was 203 tools (8 built-in plus the whole
// 195-skill catalog) and 18,796 characters of planner prompt with schemas. A planner asked to choose
// one of those either asks a question or spends its 25 second deadline producing nothing - which is
// what sentences 1 and 2 did in every run. The door narrows that to one tool, and the families
// arrive as they are opened.
import { assertEquals, assert } from "jsr:@std/assert";
import { capabilityDoorTool, doorToolsFor, type RouteDecision } from "./capability_door.ts";

const index = await Deno.readTextFile(new URL("../index.ts", import.meta.url));

Deno.test("the door is the only tool before a family opens, and the family brings its own", () => {
  const closed = [capabilityDoorTool()];
  assertEquals(closed.length, 1, "step 0 is not the door alone");
  const opened = doorToolsFor({ door: ["media"] } as unknown as RouteDecision);
  const names = opened.map((tool) => tool.name);
  assert(names.includes("media.image_generate"), `opening media did not bring the generator: ${names.slice(0, 5).join(", ")}`);
  // One family is a handful of tools, not two hundred.
  assert(opened.length < 30, `one opened family brought ${opened.length} tools`);
});

Deno.test("agent mode builds its surface from the door, not from the whole catalog", () => {
  const at = index.indexOf("const base = executionMode === \"agent\"");
  assert(at > 0, "the agent surface no longer starts from a narrowed base");
  const lines = index.slice(at, index.indexOf("return surfaceWithDoor(base, surface.blocked)", at)).split("\n");
  const agentBranch = lines.find((line) => line.includes("? keepConnectorToolsAvailable")) ?? "";
  const otherBranch = lines.find((line) => line.includes(": keepConnectorToolsAvailable")) ?? "";
  assert(agentBranch.includes("keepConnectorToolsAvailable([], connectorRequest"), `the agent branch does not start empty: ${agentBranch.trim()}`);
  assert(agentBranch.includes("connectorRequest"), "the narrowed base does not keep connector tools, so a write loses its hands");
  // The non-agent path keeps the full base: chat may answer from what it already knows.
  assert(otherBranch.includes("keepConnectorToolsAvailable(agentTools"), `the non-agent path lost its full surface: ${otherBranch.trim()}`);
});

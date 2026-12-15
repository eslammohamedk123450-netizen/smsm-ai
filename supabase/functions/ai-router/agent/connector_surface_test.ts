// The tool a connector request needs stays on the surface, whatever the model gate says.
import { assert, assertEquals } from "jsr:@std/assert";
import { gateCapability, gateToolSurface, keepConnectorToolsAvailable } from "./routing_policy.ts";

const TOOLS = [
  { name: "connected_app.read" },
  { name: "connected_app.write" },
  { name: "connected_app.read_multiple" },
  { name: "media.image_generate" },
  { name: "web.search" },
];

Deno.test("a null model identifier closes the tool surface, which is the 18:45 condition", () => {
  const gate = gateCapability("tools", { modelIdentifier: null });
  assertEquals(gate.allowed, false);
  assertEquals(gate.code, "model_unknown");
  const surface = gateToolSurface(TOOLS, { modelIdentifier: null, providerServesImages: true, imageModelRows: 1, imagePriceRows: 1 });
  const offered = surface.tools.filter((tool) => tool.available).map((tool) => tool.name);
  assert(!offered.includes("connected_app.read"), `the gate closed everything: ${offered.join(",")}`);
});

Deno.test("a read request keeps connected_app.read on the surface", () => {
  const surface = gateToolSurface(TOOLS, { modelIdentifier: null, providerServesImages: true, imageModelRows: 1, imagePriceRows: 1 });
  const kept = keepConnectorToolsAvailable(TOOLS, { toolkit: "gmail", intent: "read" }, surface.tools);
  const byName = new Map(kept.map((tool) => [tool.name, (tool as { available?: boolean }).available]));
  assertEquals(byName.get("connected_app.read"), true, "a read request lost its own tool");
  assertEquals(byName.get("connected_app.write"), false, "a read request was offered a write tool");
  // Not `false`: web.search is not gated on the model or on a key any more, and the gate leaves the
  // raw tool object untouched when it allows one, so these fixtures carry no availability of their own.
  assert(byName.get("web.search") !== false, "the search tool was removed with the connector gate");
});

Deno.test("a write request keeps connected_app.write, and a write needs no read tool", () => {
  const surface = gateToolSurface(TOOLS, { modelIdentifier: null, providerServesImages: true, imageModelRows: 1, imagePriceRows: 1 });
  const kept = keepConnectorToolsAvailable(TOOLS, { toolkit: "gmail", intent: "write" }, surface.tools);
  const byName = new Map(kept.map((tool) => [tool.name, (tool as { available?: boolean }).available]));
  assertEquals(byName.get("connected_app.write"), true);
  assertEquals(byName.get("connected_app.read"), false);
});

Deno.test("no connector request means the gate decides, as before", () => {
  const surface = gateToolSurface(TOOLS, { modelIdentifier: null, providerServesImages: true, imageModelRows: 1, imagePriceRows: 1 });
  const kept = keepConnectorToolsAvailable(TOOLS, null, surface.tools);
  assert(!kept.some((tool) => (tool as { available?: boolean }).available && String(tool.name).startsWith("connected_app")));
});

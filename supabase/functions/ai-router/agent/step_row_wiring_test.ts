// The step row is an object, not a source text.
//
// On 17 Dec a plant passed the string "[]" where the row wanted a list and the wiring test stayed green,
// because the assertion read the source text and the source text carried the wrong shape in a comment.
// The row is built by agentStepRow now, so a test can hand it a decision and read the row back.

import { assertEquals, assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { agentStepRow } from "./step_row.ts";
import { resolveRoute } from "./capability_door.ts";

const row = agentStepRow({
  decision: { action: "respond", answer: "تمام" },
  offeredTools: ["web.search", "connected_app.status"],
  schemaTools: ["web.search", "reference.part"],
  schemaChars: 944,
  routeSource: "none",
  gate: { code: "model_unmeasured", model: "mimo-v2.5:free" },
  route: resolveRoute({ text: "الدولار بكام النهاردة" }),
  doorCalls: 0,
});

Deno.test("the row carries a list where it wants a list", () => {
  assert(Array.isArray(row.schemaTools), "schemaTools is not a list");
  assert(Array.isArray(row.matched), "matched is not a list");
  assertEquals(row.schemaTools, ["web.search", "reference.part"]);
  assertEquals(row.matched, ["web.search", "reference.part"]);
  assert(Array.isArray(row.tools_offered), "tools_offered is not a list");
});

Deno.test("matched and schemaTools cannot disagree", () => {
  // One input, two names: rows written before the rename carry `matched`, and a plant that set one of
  // them to a different value is impossible when both come from the same list.
  assertEquals(row.matched, row.schemaTools);
});

Deno.test("the row says what the routing decided, and how much of it was the words", () => {
  const route = row.route as Record<string, unknown>;
  assertEquals(route.source, "none");
  assertEquals(route.door_calls, 0);
  assertEquals(row.routeSource, "none");
  assertEquals(row.schemaChars, 944);
});

Deno.test("the callback builds the row with the function, not inline", async () => {
  const ROUTER = await Deno.readTextFile(new URL("../index.ts", import.meta.url));
  assert(ROUTER.includes("result: agentStepRow({"), "the step row is inline again, so no test can read it as an object");
  assertEquals(ROUTER.includes("matched: plannerSchemaTools,"), false, "the inline row is back");
});

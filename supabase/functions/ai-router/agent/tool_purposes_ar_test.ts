// supabase/functions/ai-router/agent/tool_purposes_ar_test.ts
//
// The planner's line for the eight tools the twenty-message bench reached, and the half that was
// missing from every other line: when not to use it.
//
// Measured 18 Dec: the right tool was first in 0 of 20, and eleven of the twenty messages need no tool
// at all while the matcher still offered them one - «جهزلي رد» was handed course.lesson, «لخص» was
// handed device.read_file. A wrong candidate is not neutral: the planner tries to use it. So a line
// that only says what a tool is cannot stop that; a line that says when not to use it can.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildPlannerSystemPrompt, describeTools } from "./planner_prompt.ts";
import { TOOL_PURPOSES_AR, plannerPurposeFor } from "./tool_purposes_ar.ts";

const BENCH_TOOLS = [
  "task.create",
  "reading.link_summary",
  "reading.invoice_extract",
  "web.search",
  "document.excel",
  "device.read_file",
  "research.deep_search",
  "capability.open",
];

Deno.test("every bench tool has a line, and the line says when not to use it", () => {
  for (const name of BENCH_TOOLS) {
    const line = plannerPurposeFor(name);
    assert(line !== null, `${name} has no planner line`);
    assert(line!.length > 120, `${name}'s line is too short to carry what, when and when not: ${line}`);
    // The negative half is the one that stops a wrong candidate from being used.
    assert(/متستخدمهاش|مش /.test(line!), `${name}'s line never says when not to use it: ${line}`);
  }
});

Deno.test("the line is what the planner reads, not the 58-character cut", () => {
  const tools = BENCH_TOOLS.map((name) => ({ name, description: "وصف الكتالوج القديم المقطوع", effect: "read" as const }));
  const listed = describeTools(tools);
  for (const name of BENCH_TOOLS) {
    assert(listed.includes(TOOL_PURPOSES_AR[name]), `${name} still shows the catalog's cut line`);
  }
  assertEquals(listed.includes("وصف الكتالوج القديم المقطوع"), false, "a bench tool still shows the old description");
});

Deno.test("a tool with no line keeps the catalog's description, cut as before", () => {
  const listed = describeTools([{ name: "some.other_tool", description: "وصف طويل جداً عن الأداة دي وبتعمل إيه بالظبط في الكتالوج وامتى تتنادى وامتى ما تتناديش خالص", effect: "read" }]);
  assert(listed.includes("some.other_tool - "), listed);
  assert(listed.includes("…"), `the catalog line is not cut any more: ${listed}`);
});

Deno.test("the lines reach the prompt the planner is given", () => {
  const prompt = buildPlannerSystemPrompt(BENCH_TOOLS.map((name) => ({ name, description: "x", effect: "read" as const })));
  for (const name of BENCH_TOOLS) assert(prompt.includes(TOOL_PURPOSES_AR[name]), `${name}'s line is not in the prompt`);
});

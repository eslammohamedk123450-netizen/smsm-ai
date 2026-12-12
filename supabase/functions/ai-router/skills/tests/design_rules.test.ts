// Design: the chart rules ported from the upstream create-viz skill, and the dashboard KPI rule
// from build-dashboard. They are prompt rules, so the test asserts what the model is handed.
import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { INFOGRAPHIC_PROMPT } from "../families/design.ts";

Deno.test("design.infographic: the model is told how to choose a chart type", () => {
  const prompt = INFOGRAPHIC_PROMPT("مقارنة مبيعات الفروع");
  assert(prompt.includes("خط") || prompt.includes("line"), "no trend rule");
  assert(prompt.includes("أعمدة") || prompt.includes("bar"), "no comparison rule");
  assert(prompt.includes("نصيب") || prompt.includes("pie"), "no share rule");
});

Deno.test("design.infographic: the model is told the axis and sorting rules", () => {
  const prompt = INFOGRAPHIC_PROMPT("ترتيب الفروع حسب المبيعات");
  assert(prompt.includes("وحدة"), "no unit rule for the axis");
  assert(prompt.includes("ترتيب") || prompt.includes("مرتّب"), "no sorting rule");
  assert(prompt.includes("صفر"), "no truncated-axis rule");
});

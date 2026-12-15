// Design: the chart rules ported from the upstream create-viz skill, and the dashboard KPI rule
// from build-dashboard. They are prompt rules, so the test asserts what the model is handed.
import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { INFOGRAPHIC_PROMPT } from "../families/design.ts";
import { runSkill } from "../runner.ts";
import { stubCtx } from "./_stub.ts";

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

// The same lesson as the PDF skill: a test that never calls the skill proves nothing about it.
Deno.test("design.infographic: the skill hands the rules to the model and refuses an empty ask", async () => {
  const { ctx, capture } = stubCtx('{"kind":"stats","title":"المبيعات","items":[{"value":"12","label":"فرع"}]}');
  const asked = await runSkill("design.infographic", { text: "مقارنة مبيعات الفروع" }, ctx);
  assert(asked.ok, asked.text);
  const prompt = capture.users.at(-1) ?? "";
  assert(prompt.includes("أعمدة") || prompt.includes("bar"), "the chart rules never reached the model");
  assert(prompt.includes("مبيعات"), "the request never reached the model");
  const empty = await runSkill("design.infographic", { text: "" }, ctx);
  assert(!empty.ok, "an empty request was accepted");
});

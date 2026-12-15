// Design family: the model writes a drawing, this side decides whether the drawing is safe and
// well-formed enough to hand back as a file.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runSkill } from "../runner.ts";
import { stubCtx, text } from "./_stub.ts";

const CHART = "```json\n" + JSON.stringify({
  kind: "chart",
  title: "مبيعات",
  chart: { type: "bar", labels: ["يناير", "فبراير"], datasets: [{ label: "مبيعات", data: [120, 150] }] },
}) + "\n```";

Deno.test("design.image_prompt: turns a description into a prompt, refuses a one-word one", async () => {
  const short = stubCtx();
  const refused = await runSkill("design.image_prompt", { text: "قطة" }, short.ctx);
  assertEquals(refused.ok, false);
  assertEquals(refused.refused, "no_description");
  assertEquals(short.capture.calls, 0);

  const { ctx } = stubCtx("A cozy Egyptian cafe at sunset, warm light, 35mm");
  const result = await runSkill("design.image_prompt", { text: "مقهى مصري وقت الغروب" }, ctx);
  assertEquals(result.ok, true);
  assertEquals(result.text, "A cozy Egyptian cafe at sunset, warm light, 35mm");
});

Deno.test("design.infographic: draws the user's own numbers into a real SVG", async () => {
  const { ctx, capture } = stubCtx(CHART);
  const result = await runSkill("design.infographic", { text: "ارسم مبيعات يناير 120 وفبراير 150" }, ctx);
  assertEquals(result.ok, true, result.text);
  assertEquals(capture.uploads.length, 1);
  const svg = text(capture.uploads[0].bytes);
  assert(svg.startsWith("<svg") && svg.endsWith("</svg>"), "the file is not a complete SVG");
  assert(capture.uploads[0].filename.endsWith(".svg"), capture.uploads[0].filename);
  assert((svg.match(/<rect /g)?.length ?? 0) >= 4, "the chart drew no bars");
  assert(svg.includes("١٢٠") && svg.includes("١٥٠"), "the numbers the user gave are not on the drawing");
});

Deno.test("design.infographic: refuses when the model returns no data to draw", async () => {
  const { ctx, capture } = stubCtx("لا أستطيع");
  const result = await runSkill("design.infographic", { text: "ارسم لي شيئاً جميلاً جداً" }, ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "bad_data");
  assertEquals(capture.uploads.length, 0);
});

Deno.test("design.logo_svg: strips scripts, handlers and external references from the model's SVG", async () => {
  const hostile = "```svg\n<svg viewBox=\"0 0 512 512\" onload=\"x()\"><script>x()</script>" +
    "<foreignObject><iframe src=\"a\"/></foreignObject><image href=\"https://e.com/a.png\"/>" +
    "<rect width=\"512\" height=\"512\" fill=\"#123\"/><a href=\"javascript:x()\"><text x=\"9\" y=\"9\">ركن</text></a>" +
    "<use href=\"https://e.com/s.svg#a\"/></svg>\n```";
  const { ctx, capture } = stubCtx(hostile);
  const result = await runSkill("design.logo_svg", { text: "شعار لمقهى اسمه ركن" }, ctx);
  assertEquals(result.ok, true, result.text);
  const svg = text(capture.uploads[0].bytes);
  assert(!/script|onload|iframe|foreignObject|<image|javascript:|e\.com/i.test(svg), svg);
  assert(svg.includes("<rect") && svg.includes("ركن"), "the drawing or the Arabic name was lost in the strip");
});

Deno.test("design.logo_svg: refuses when the model returns no SVG at all", async () => {
  const { ctx } = stubCtx("هذا نص بلا شعار");
  const result = await runSkill("design.logo_svg", { text: "شعار لمقهى" }, ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "no_svg");
});

// Batch B: accessibility review plus the web animation set, all landing in the site family because
// they are about the pages we build. Each test drives the skill and asserts the rules reach the model.
import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runSkill } from "../runner.ts";
import { stubCtx } from "./_stub.ts";

const IDS = [
  "site.accessibility_review",
  "site.animation_timeline",
  "site.animation_performance",
  "site.animate",
  "site.remove_animations",
  "site.animation_principles",
];

for (const id of IDS) {
  Deno.test(`${id}: is registered and hands its rules to the model`, async () => {
    const { ctx, capture } = stubCtx();
    const result = await runSkill(id, { text: "صفحة الهبوط" }, ctx);
    assert(result.ok, `${id}: ${result.text}`);
    const prompt = (capture.systems.at(-1) ?? "") + (capture.users.at(-1) ?? "");
    assert(prompt.includes("صفحة الهبوط"), `${id} never sent the request to the model`);
    assert(prompt.length > 400, `${id} sent no rules at all`);
  });
}

Deno.test("site.accessibility_review: WCAG 2.1 AA checks reach the model", async () => {
  const { ctx, capture } = stubCtx();
  const result = await runSkill("site.accessibility_review", { text: "صفحة الهبوط بتاعتنا" }, ctx);
  assert(result.ok, result.text);
  const prompt = (capture.systems.at(-1) ?? "") + (capture.users.at(-1) ?? "");
  assert(prompt.includes("WCAG"), "no WCAG reference");
  assert(prompt.includes("تباين") || prompt.includes("contrast"), "no contrast rule");
  assert(prompt.includes("كيبورد") || prompt.includes("keyboard"), "no keyboard rule");
  assert(prompt.includes("قارئ الشاشة") || prompt.includes("screen reader"), "no screen reader rule");
});

Deno.test("site.animation_performance: the frame budget rules reach the model", async () => {
  const { ctx, capture } = stubCtx();
  const result = await runSkill("site.animation_performance", { text: "الحركة بتهنج على الموبايل" }, ctx);
  assert(result.ok, result.text);
  const prompt = (capture.systems.at(-1) ?? "") + (capture.users.at(-1) ?? "");
  assert(prompt.includes("transform") || prompt.includes("composite"), "no composite-only rule");
  assert(prompt.includes("will-change") || prompt.includes("GPU"), "no GPU layer guidance");
});

Deno.test("site.remove_animations: it removes rather than replaces", async () => {
  const { ctx, capture } = stubCtx();
  const result = await runSkill("site.remove_animations", { text: "شيل الأنيميشن من صفحة الأسعار" }, ctx);
  assert(result.ok, result.text);
  const prompt = (capture.systems.at(-1) ?? "") + (capture.users.at(-1) ?? "");
  assert(prompt.includes("احذف") || prompt.includes("شيل"), "no removal instruction");
  assert(prompt.includes("بديل") || prompt.includes("بدون حركة"), "no no-animation fallback");
});

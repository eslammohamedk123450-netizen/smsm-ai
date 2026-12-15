// Writing family. Every one of these is a model skill: the runner hands the skill's own Studio
// instruction to the pool, so what has to be true is that the instruction, the platform's
// no-invention rule and the user's text all arrive, and that an empty body is refused in words.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { getSpec } from "../all.ts";
import { runSkill } from "../runner.ts";
import { stubCtx } from "./_stub.ts";

const NO_INVENTION = "قاعدة ملزمة تسبق أي تعليم آخر";

const SAMPLES: Record<string, Record<string, unknown>> = {
  "writing.translate": { text: "السلام عليكم", to: "English" },
  "writing.proofread": { text: "هذا نص فيه أخطاء إملائية كثيرة" },
  "writing.tashkeel": { text: "اللغة العربية جميلة" },
  "writing.formal_email": { text: "عايز أطلب إجازة بكرة", to: "المدير" },
  "writing.social_post": { text: "افتتحنا فرعاً جديداً في طنطا" },
  "writing.ad_copy": { text: "عرض على القهوة المختصة" },
  "writing.cover_letter": { text: "أقدم على وظيفة محاسب" },
  "writing.official_request": { text: "طلب نقل داخلي" },
  "writing.application": { text: "أقدم على منحة دراسية" },
  "writing.content_ideas": { text: "حساب عن الطبخ المصري" },
};

for (const [id, sample] of Object.entries(SAMPLES)) {
  Deno.test(`${id}: carries its instruction, the no-invention rule and the user's text`, async () => {
    const spec = getSpec(id);
    assert(spec, `${id} is not defined in any family`);
    assert(spec.instruction, `${id} has no instruction`);
    const { ctx, capture } = stubCtx("إجابة الموديل");
    const result = await runSkill(id, sample, ctx);
    assertEquals(result.ok, true, result.text);
    assertEquals(result.text, "إجابة الموديل");
    assertEquals(capture.calls, 1);
    assert(capture.systems[0].includes(NO_INVENTION), "the no-invention rule did not reach the model");
    assert(capture.systems[0].includes(spec.instruction!), "the skill's own instruction did not reach the model");
    assertEquals(capture.users[0], String(sample.text));
  });
}

Deno.test("writing.translate: tells the model the target language it was given", async () => {
  const { ctx, capture } = stubCtx("Hello");
  const result = await runSkill("writing.translate", { text: "السلام عليكم", to: "English" }, ctx);
  assertEquals(result.ok, true);
  assert(capture.systems[0].includes("اللغة الهدف: English"));
});

for (const id of Object.keys(SAMPLES)) {
  Deno.test(`${id}: an empty body is refused in words, never written from nothing`, async () => {
    const { ctx, capture } = stubCtx();
    const result = await runSkill(id, { text: "   " }, ctx);
    assertEquals(result.ok, false, `${id} wrote an answer from an empty body`);
    assertEquals(result.refused, "no_text");
    assertEquals(capture.calls, 0, "the model was called for an empty body");
  });
}

Deno.test("writing.proofread: an over-long body is refused instead of silently cut", async () => {
  const { ctx } = stubCtx();
  const result = await runSkill("writing.proofread", { text: "ا".repeat(5000) }, ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "too_long");
});

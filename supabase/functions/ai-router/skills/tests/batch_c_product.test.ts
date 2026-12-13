// Batch C: the product, marketing and ops set. Every skill in this batch is pure text - no
// toolPath, no file, no mailbox, no page, no database, no money - so they land under one shared
// proof, per the standing rule: each skill's distinctive rules must reach the model, and stripping
// one skill's instruction must fail that skill's own assertion (the mutation is recorded in the
// commit record block, not left as a claim here).
import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runSkill } from "../runner.ts";
import { stubCtx } from "./_stub.ts";

// The request each skill is driven with, and the rules that only that skill carries.
const CASES: Record<string, { ask: string; markers: string[] }> = {
  "product.write_spec": { ask: "طلب تجريبي", markers: ["غير الأهداف", "معايير القبول", "مواصفة منتج"] },
  "product.sprint_plan": { ask: "طلب تجريبي", markers: ["السعة الحقيقية", "P0", "الفائض"] },
  "product.stakeholder_update": { ask: "طلب تجريبي", markers: ["تصعيد خطر", "الخلاصة أولاً", "الجمهور يحدد"] },
  "product.brand_review": { ask: "طلب تجريبي", markers: ["قبل/بعد", "المصطلحات المعتمدة", "الخطورة"] },
  "product.summarize_meeting": { ask: "طلب تجريبي", markers: ["غير محدد", "القرارات", "المهام", "اتغير بين اجتماع واجتماع"] },
  "product.roadmap": { ask: "طلب تجريبي", markers: ["الآن/بعد كده/لاحقاً", "مفيش سعة زيادة"] },
  "product.metrics_review": { ask: "طلب تجريبي", markers: ["المستهدف", "موسمية", "تلات أفعال"] },
  "product.brainstorming": { ask: "طلب تجريبي", markers: ["تلات افتراضات", "بدائل مختلفة فعلاً", "سؤال واحد قوي"] },
  "product.competitive_brief": { ask: "طلب تجريبي", markers: ["نتفرّق", "parity", "غير مؤكدة"] },
  "product.seo_audit": { ask: "طلب تجريبي", markers: ["الكلمات المفتاحية", "فجوات المحتوى", "البيانات المنظمة"] },
  "product.capacity_plan": { ask: "طلب تجريبي", markers: ["نسبة الاستغلال", "فايض ولا عجز"] },
  "product.process_doc": { ask: "طلب تجريبي", markers: ["RACI", "الاستثناءات", "مقاييس النجاح"] },
  "product.task_management": { ask: "طلب تجريبي", markers: ["متضفش مهام من عندك", "المتأخر", "الأولوية"] },
  "product.knowledge_synthesis": { ask: "طلب تجريبي", markers: ["درجة الثقة", "اشيل التكرار", "بتتعارض"] },
  "product.executive_summary": { ask: "طلب تجريبي", markers: ["250", "الخلاصة أولاً", "الادعاءات"] },
};

const IDS = Object.keys(CASES);

for (const id of IDS) {
  Deno.test(`${id}: is registered and hands its rules to the model`, async () => {
    const { ctx, capture } = stubCtx();
    const result = await runSkill(id, { text: CASES[id].ask }, ctx);
    assert(result.ok, `${id}: ${result.text}`);
    const prompt = (capture.systems.at(-1) ?? "") + (capture.users.at(-1) ?? "");
    assert(prompt.includes(CASES[id].ask), `${id} never sent the request to the model`);
    for (const marker of CASES[id].markers) {
      assert(prompt.includes(marker), `${id} lost its rule: ${marker}`);
    }
  });
}

Deno.test("product.write_spec: batch C prompts are distinct, not one prompt under fifteen names", async () => {
  const seen = new Map<string, string>();
  for (const id of IDS) {
    const { ctx, capture } = stubCtx();
    await runSkill(id, { text: CASES[id].ask }, ctx);
    const prompt = (capture.systems.at(-1) ?? "") + (capture.users.at(-1) ?? "");
    const twin = seen.get(prompt);
    assert(!twin, `${id} sends the same prompt as ${twin}`);
    seen.set(prompt, id);
  }
});

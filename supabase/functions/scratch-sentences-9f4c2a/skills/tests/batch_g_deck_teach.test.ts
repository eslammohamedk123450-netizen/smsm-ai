// Batch G: a persuasive deck and a lesson-plan audit. Two skills, two proofs.
import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runSkill } from "../runner.ts";
import { stubCtx } from "./_stub.ts";

const CASES: Record<string, { ask: string; markers: string[] }> = {
  "deck.persuasive": {
    ask: "عرض لمجلس الإدارة عن توسيع الفريق",
    markers: ["القوس السردي", "فكرة واحدة لكل شريحة", "العنوان جملة كاملة", "١٢ كلمة"],
  },
  "teach.lesson_audit": {
    ask: "خطة درس كسور للصف الرابع",
    markers: ["الخطة المنقّحة", "الخطورة", "بيتكلفه تعلم الطالب", "ادعاء محتاج تحقق"],
  },
};

for (const id of Object.keys(CASES)) {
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

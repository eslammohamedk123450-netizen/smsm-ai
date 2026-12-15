// Batch F: agenda, feature-request triage, change request and changelog. All four pure text, one
// shared proof: each skill's own rules must reach the model with the request.
import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runSkill } from "../runner.ts";
import { stubCtx } from "./_stub.ts";

const CASES: Record<string, { ask: string; markers: string[] }> = {
  "meet.agenda": { ask: "شغل محتاج تنظيم", markers: ["هدف الاجتماع", "مالك", "متسألش"] },
  "product.feature_requests": { ask: "شغل محتاج تنظيم", markers: ["Opportunity Score", "موضوعات", "أهم تلات"] },
  "ops.change_request": { ask: "شغل محتاج تنظيم", markers: ["خطة رجوع", "غير محدد", "الموافقات"] },
  "docs.wiki_changelog": { ask: "شغل محتاج تنظيم", markers: ["تغيير كاسر", "جمّع بالفترة", "مصطلحات المشروع"] },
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

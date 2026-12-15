// Batch E: reviewing a change and planning one. Both pure text, one shared proof.
import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runSkill } from "../runner.ts";
import { stubCtx } from "./_stub.ts";

const CASES: Record<string, { ask: string; markers: string[] }> = {
  "code.review": { ask: "شغل محتاج مراجعة", markers: ["خمسة محاور", "كود ميت", "parameterized", "رجوع العطل"] },
  "work.plan": { ask: "شغل محتاج مراجعة", markers: ["Consumes", "Produces", "اختبار الفاشل", "كوميت"] },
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

// Batch H: Arabic dialect detection, the private meeting brief, and the multi-meeting rule folded into
// the summary skill we already had instead of a sixth way to summarise a meeting.
import { assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runSkill } from "../runner.ts";
import { stubCtx } from "./_stub.ts";

const CASES: Record<string, { ask: string; markers: string[] }> = {
  "writing.dialect": {
    ask: "إزيك يا صاحبي، عايز أروح السينما النهاردة",
    markers: ["مصري", "خليجي", "شامي", "درجة الثقة", "الرد يتبع لهجة المستخدم"],
  },
  "meet.brief": {
    ask: "اجتماع مع المستثمر بكرة",
    markers: ["المراهنات", "مواقف الأطراف", "الأسئلة المتوقعة", "استنتاج"],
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

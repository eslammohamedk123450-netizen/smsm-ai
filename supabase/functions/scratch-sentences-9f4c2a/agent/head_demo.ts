// supabase/functions/ai-router/agent/head_demo.ts
//
// What a turn looks like to the person, printed from the real composer with a scripted model and a
// fake skill surface: no provider, no key, no network. Run it to see the collapsed stream, the same
// stream opened, and the answer.
//
//   deno run --no-lock --node-modules-dir=none --allow-all head_demo.ts

import { runHeadTurn, type HeadModel, type HeadStage } from "./head.ts";
import { StepStream } from "./steps.ts";
import type { LiveSkill } from "./staged_loop.ts";
import type { SkillContext, SkillResult } from "../skills/types.ts";

const NOTE = JSON.stringify({
  known: ["محتاج ملخص للاجتماع"],
  gaps: [],
  approach: "أقرا النص وأرجع بالمواعيد والنقاط",
  done: ["المواعيد كلها موجودة في الملخص"],
});
const TASKS = JSON.stringify([{ id: "t1", outcome: "ملخص الاجتماع", needs: [], owner: "agent" }]);
const PLAN = JSON.stringify([
  { task: "t1", skill: "writing.proofread", input: { text: "اجتماع بكرة الساعة ١٠" }, why: "بلخص كلام الاجتماع" },
]);

const answers: Record<string, string> = {
  thinking: NOTE,
  organising: TASKS,
  planning: PLAN,
  reporting: "الاجتماع بكرة الساعة ١٠، والمطلوب قرار في الميزانية.",
  review: '{"verdict":"pass","problems":[]}',
};

const model: HeadModel = async (call) => answers[call.stage as HeadStage] ?? "";

const live: LiveSkill[] = [
  { id: "writing.proofread", description: "يلخص نصاً في نقاط قصيرة.", effect: "read", tier: "act" },
];

const skills = {
  live: () => live,
  run: async (): Promise<SkillResult> => ({ ok: true, text: "اجتماع بكرة الساعة ١٠ - قرار الميزانية" }),
};

const steps = new StepStream();
const turn = await runHeadTurn({
  request: "لخص لي اجتماع بكرة",
  today: "2026-12-09",
  model,
  skills,
  skillContext: { supabase: null, userId: "demo" } as unknown as SkillContext,
  steps,
});

console.log("==== اللي بيشوفه على الشاشة (مطوي)");
for (const row of turn.steps.rows) console.log(`  ${row.line}`);
if (turn.steps.moreLine) console.log(`  ${turn.steps.moreLine}`);

console.log("\n==== لو فتح الخطوات");
for (const event of steps.all()) {
  const detail = event.detail?.tool ? ` [${event.detail.tool}]` : "";
  console.log(`  ${event.stage}/${event.status}: ${event.line}${detail} (+${event.at}ms)`);
}

console.log("\n==== الرد");
console.log(turn.answer);

console.log("\n==== المراحل");
for (const stage of turn.stages) {
  console.log(`  ${stage.stage.padEnd(13)} ${stage.status.padEnd(8)} calls=${stage.modelCalls} actions=${stage.actions} ms=${stage.ms} ${stage.note ?? ""}`);
}
console.log(`\n  الحالة: ${turn.status} · مكالمات الموديل: ${turn.modelCalls}`);

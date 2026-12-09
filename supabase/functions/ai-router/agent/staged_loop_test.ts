// supabase/functions/ai-router/agent/staged_loop_test.ts
//
// Every test here is a scripted fake model and a fake skill surface: no provider, no key, no
// network. Each scenario was run against the loop before the behaviour it asserts existed, and
// failed for the reason named in its title.

import {
  runStagedLoop,
  type LiveSkill,
  type LoopModel,
  type ModelCall,
  type SkillSurface,
  type StageName,
} from "./staged_loop.ts";
import { blockedSkills, createLiveSkillSurface, liveSkills } from "./live_skills.ts";
import type { SkillContext, SkillResult } from "../skills/types.ts";

const ctx = { supabase: {}, userId: "user-1" } as unknown as SkillContext;

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function scripted(
  answers: Partial<Record<StageName, string>>,
  hooks: { onCall?: (call: ModelCall) => void } = {},
): { model: LoopModel; calls: ModelCall[] } {
  const calls: ModelCall[] = [];
  const model: LoopModel = async (call) => {
    calls.push(call);
    hooks.onCall?.(call);
    const answer = answers[call.stage];
    if (answer === undefined) throw new Error(`no scripted answer for stage ${call.stage}`);
    return answer;
  };
  return { model, calls };
}

const LIVE: LiveSkill[] = [{ id: "writing.proofread", description: "يلخص نصاً كتبه المستخدم في نقاط قصيرة." }];

function surface(
  handler: (id: string, input: Record<string, unknown>) => Promise<SkillResult> = async () => ({ ok: true, text: "نص" }),
  live: LiveSkill[] = LIVE,
): { skills: SkillSurface; calls: Array<{ id: string; input: Record<string, unknown> }> } {
  const calls: Array<{ id: string; input: Record<string, unknown> }> = [];
  return {
    calls,
    skills: {
      live: () => live,
      run(id, input) {
        calls.push({ id, input });
        return handler(id, input);
      },
    },
  };
}

const UNDERSTOOD = '{"goal":"يلخص نص المستخدم","clarification":"","integration":null}';

Deno.test("a skill runs and the answer reports what came back", async () => {
  const { model, calls } = scripted({
    understand: UNDERSTOOD,
    plan: '{"steps":[{"kind":"skill","skill":"writing.proofread","input":{"text":"اجتماع بكرة"},"why":"التلخيص"}]}',
    report: "الملخص: الاجتماع بكرة الساعة ١٠.",
  });
  const skills = surface(async () => ({ ok: true, text: "الاجتماع بكرة الساعة ١٠." }));
  const result = await runStagedLoop({
    request: "لخص لي: اجتماع بكرة الساعة ١٠",
    skills: skills.skills,
    model,
    skillContext: ctx,
  });

  check(result.status === "answered", `expected an answer, got ${result.status}`);
  check(skills.calls.length === 1 && skills.calls[0].id === "writing.proofread", "the planned skill did not run exactly once");
  check(result.ledger.length === 1 && result.ledger[0].status === "observed", "the skill result was not recorded as an observation");
  check(result.ledger[0].evidence.includes("content"), "the observation does not carry the content it returned");
  check(result.answer.includes("الاجتماع بكرة الساعة ١٠"), "the answer dropped what the skill returned");
  check(calls.map((call) => call.stage).join(",") === "understand,plan,report", `unexpected model stages: ${calls.map((call) => call.stage).join(",")}`);
});

Deno.test("a write stops the loop and asks for his approval with the exact payload", async () => {
  const { model } = scripted({
    understand: '{"goal":"يبعت إيميل لسارة","clarification":"","integration":"gmail"}',
    plan: '{"steps":[{"kind":"connected_app","integration":"gmail","tool":"write","input":{"to":"sara@example.com","subject":"الاجتماع","body":"تمام بكرة"},"why":"الإرسال"}]}',
  });
  const skills = surface();
  let connected = 0;
  const result = await runStagedLoop({
    request: "ابعت إيميل لسارة أقول لها الاجتماع تمام بكرة",
    skills: skills.skills,
    model,
    skillContext: ctx,
    connectedApp: async () => {
      connected += 1;
      return { ok: true, evidence: ["sent"] };
    },
  });

  check(result.status === "needs_approval", `a write without approval must stop the loop, got ${result.status}`);
  check(connected === 0, "the connected-app write ran before he approved it");
  check(result.approval?.input.to === "sara@example.com", "the approval preview did not carry the exact recipient");
  check(result.answer.includes("sara@example.com"), "the words he approves do not show the payload");
  check(result.ledger.length === 0, "nothing may be recorded as done before the approval");
});

Deno.test("a failed skill is reported in the tool's own words and never as a success", async () => {
  const failure = "تعذّر تنفيذ المهارة (boom). لم يُنشأ أي ملف ولم يُحفظ شيء.";
  const { model } = scripted({
    understand: UNDERSTOOD,
    plan: '{"steps":[{"kind":"skill","skill":"writing.proofread","input":{"text":"نص"},"why":"التلخيص"}]}',
    report: "معلش، حصلت مشكلة في التنفيذ.",
  });
  const skills = surface(async () => ({ ok: false, text: failure, refused: "skill_failed" }));
  const result = await runStagedLoop({
    request: "لخص لي النص ده",
    skills: skills.skills,
    model,
    skillContext: ctx,
  });

  check(result.ledger[0]?.status === "failed", "the failure was not recorded as a failure");
  check(result.answer.includes(failure), "the answer did not carry the tool's own failure words");
  check(!/تم |حفظت|بعت/.test(result.answer), "the answer claims something the tool never did");
});

Deno.test("the action cap stops the loop and names the step it did not run", async () => {
  const { model } = scripted({
    understand: UNDERSTOOD,
    plan: '{"steps":[' +
      '{"kind":"skill","skill":"writing.proofread","input":{"text":"أ"},"why":"1"},' +
      '{"kind":"skill","skill":"writing.proofread","input":{"text":"ب"},"why":"2"},' +
      '{"kind":"skill","skill":"writing.proofread","input":{"text":"ج"},"why":"3"}]}',
  });
  const skills = surface(async () => ({ ok: true, text: "ملخص" }));
  const result = await runStagedLoop({
    request: "لخص التلاتة",
    skills: skills.skills,
    model,
    skillContext: ctx,
    caps: { actions: 2 },
  });

  check(result.status === "failed" && result.reason === "action_cap", `expected the action cap, got ${result.status}/${result.reason}`);
  check(skills.calls.length === 2, `the loop ran ${skills.calls.length} actions with a cap of 2`);
  check(result.ledger.length === 2, "the ledger does not match the actions that actually ran");
  check(result.answer.includes("writing.proofread"), "the answer does not name the step it did not run");
  check(result.answer.includes("الحد الأقصى"), "the answer does not say it stopped at a cap");
});

Deno.test("the verify stage throws out a claim no observation supports", async () => {
  const { model } = scripted({
    understand: UNDERSTOOD,
    plan: '{"steps":[{"kind":"skill","skill":"writing.proofread","input":{"text":"نص"},"why":"التلخيص"}]}',
    report: "حفظت الملف وبعتهولك على الإيميل.",
  });
  const skills = surface(async () => ({ ok: true, text: "الملخص في سطرين." }));
  const result = await runStagedLoop({
    request: "لخص لي النص",
    skills: skills.skills,
    model,
    skillContext: ctx,
  });

  check(result.status === "failed" && result.reason === "unverified", `expected the guard to fail the turn, got ${result.status}/${result.reason}`);
  check(!result.answer.includes("حفظت"), "the unsupported claim survived into the answer");
  check(!result.answer.includes("بعتهولك"), "the unsupported send claim survived into the answer");
  check(result.answer.includes("الملخص في سطرين"), "the honest answer dropped what was actually observed");
  const verify = result.stages.find((stage) => stage.stage === "verify" && stage.status === "failed");
  check(verify, "the verify stage did not record the failure");
});

Deno.test("the wall clock stops the loop before it spends another model call", async () => {
  let clock = 0;
  const { model, calls } = scripted(
    { understand: UNDERSTOOD },
    { onCall: () => { clock += 60_000; } },
  );
  const skills = surface();
  const result = await runStagedLoop({
    request: "لخص لي النص",
    skills: skills.skills,
    model,
    skillContext: ctx,
    caps: { wallClockMs: 45_000 },
    now: () => clock,
  });

  check(result.status === "failed" && result.reason === "timed_out", `expected a timeout, got ${result.status}/${result.reason}`);
  check(calls.length === 1, `the loop kept calling the model after the clock ran out (${calls.length} calls)`);
  check(skills.calls.length === 0, "the loop ran a skill after the clock ran out");
  check(result.answer.length > 0, "a timeout produced no words for the user");
});

Deno.test("a delete is handed back before anything is planned", async () => {
  const { model, calls } = scripted({ understand: '{"goal":"يحذف إيميلات قديمة","clarification":"","integration":"gmail"}' });
  const skills = surface();
  const result = await runStagedLoop({
    request: "امسح الإيميلات القديمة من الجيميل",
    skills: skills.skills,
    model,
    skillContext: ctx,
    connectedApp: async () => {
      throw new Error("a hand-back must never reach the connector");
    },
  });

  check(result.status === "handed_back", `expected a hand-back, got ${result.status}`);
  check(result.rule === "gmail.delete", `unexpected rule: ${result.rule}`);
  check(calls.length === 1, "the loop planned a step for an action it may never do");
  check(skills.calls.length === 0, "the loop ran a skill on a hand-back request");
  check(result.answer.includes("مش من حقي"), "the hand-back words do not say it is his to do");
});

Deno.test("a blocked skill is never visible to the planner and cannot be run by id", async () => {
  const { model, calls } = scripted({
    understand: UNDERSTOOD,
    plan: '{"steps":[{"kind":"skill","skill":"design.website","input":{},"why":"موقع"}]}',
  });
  const skills = surface();
  const result = await runStagedLoop({
    request: "اعمل لي موقع",
    skills: skills.skills,
    model,
    skillContext: ctx,
  });

  check(result.status === "failed" && result.reason === "plan_failed", `expected the plan to be refused, got ${result.status}/${result.reason}`);
  check(result.answer.includes("design.website"), "the refusal does not name the skill it refused");
  check(skills.calls.length === 0, "a skill the plan was not allowed to name still ran");
  const planPrompt = calls.find((call) => call.stage === "plan")?.messages[0].content ?? "";
  check(!planPrompt.includes("design.website"), "the planner was shown a skill that is not live");
  check(planPrompt.includes("writing.proofread"), "the planner was not shown the live skills");
});

Deno.test("the real registry surface hides the catalog-only skills and refuses them by id", async () => {
  const surface = createLiveSkillSurface(ctx);
  const live = surface.live().map((skill) => skill.id);
  const blocked = blockedSkills().map((skill) => skill.id);

  check(live.includes("writing.proofread"), "a live skill is missing from the surface");
  check(blocked.includes("design.website"), "the catalog-only list no longer carries design.website");
  check(!live.includes("design.website"), "a catalog-only skill is offered to the planner");
  check(liveSkills().length === live.length, "the surface and liveSkills() disagree");

  const refused = await surface.run("design.website", {});
  check(refused.ok === false && refused.refused === "not_live", "a blocked skill was allowed to run by id");
});

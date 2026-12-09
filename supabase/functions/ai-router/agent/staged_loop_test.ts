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
import {
  blockedSkills,
  createLiveSkillSurface,
  declaredTier,
  liveSkillFromSpec,
  liveSkills,
} from "./live_skills.ts";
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

const LIVE: LiveSkill[] = [{
  id: "writing.proofread",
  description: "يلخص نصاً كتبه المستخدم في نقاط قصيرة.",
  effect: "read",
  tier: "act",
}];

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

Deno.test("a skill the family declares as a write stops the loop before it runs", async () => {
  const write: LiveSkill[] = [{
    id: "gmail.create_draft",
    description: "يكتب مسودة إيميل.",
    effect: "write",
    tier: "ask",
    toolPath: "composio GMAIL_CREATE_EMAIL_DRAFT",
  }];
  const { model } = scripted({
    understand: '{"goal":"يكتب مسودة لسارة","clarification":"","integration":"gmail"}',
    plan:
      '{"steps":[{"kind":"skill","skill":"gmail.create_draft","input":{"to":"sara@example.com","subject":"الاجتماع","body":"تمام بكرة"},"why":"المسودة"}]}',
  });
  const skills = surface(async () => ({ ok: true, text: "اتكتبت المسودة" }), write);
  const result = await runStagedLoop({
    request: "اكتب مسودة لسارة أقول لها الاجتماع تمام بكرة",
    skills: skills.skills,
    model,
    skillContext: ctx,
  });

  check(result.status === "needs_approval", `a write without approval must stop the loop, got ${result.status}`);
  check(skills.calls.length === 0, "the write ran before he approved it");
  check(result.approval?.skill === "gmail.create_draft", "the approval does not name the exact skill");
  check(result.approval?.tool === "composio GMAIL_CREATE_EMAIL_DRAFT", "the approval does not show the exact call");
  check(result.approval?.input.to === "sara@example.com", "the approval preview did not carry the exact recipient");
  check(result.answer.includes("sara@example.com"), "the words he approves do not show the payload");
  check(result.ledger.length === 0, "nothing may be recorded as done before the approval");
});

Deno.test("a skill whose family refuses is a refusal in the loop's own words, never a success", async () => {
  const refusal = "الأداة دي مش من الأدوات المسموح بها في عيلة جيميل، فما اتنفّذش حاجة.";
  const { model, calls } = scripted({
    understand: '{"goal":"يبعت إيميل","clarification":"","integration":"gmail"}',
    plan: '{"steps":[{"kind":"skill","skill":"gmail.send","input":{"to":"sara@example.com"},"why":"الإرسال"}]}',
  });
  const live: LiveSkill[] = [{
    id: "gmail.send",
    description: "يبعت إيميل.",
    effect: "write",
    tier: "act",
    toolPath: "composio GMAIL_SEND_EMAIL",
  }];
  const skills = surface(async () => ({ ok: false, text: refusal, refused: "tool_not_allowed" }), live);
  const result = await runStagedLoop({
    request: "ابعت الإيميل",
    skills: skills.skills,
    model,
    skillContext: ctx,
  });

  check(result.status === "refused", `a family refusal was reported as ${result.status}`);
  check(result.reason === "permission_refused", `unexpected reason: ${result.reason}`);
  check(result.answer.includes(refusal), "the refusal does not carry the family's own sentence");
  check(!/تم |بعت|حفظت/.test(result.answer), "the refusal claims the call succeeded");
  check(result.ledger.every((entry) => entry.status !== "observed"), "a refused call was recorded as an observation");
  check(
    calls.map((call) => call.stage).join(",") === "understand,plan",
    `the loop wrote a report for a refused call: ${calls.map((call) => call.stage).join(",")}`,
  );
});

Deno.test("a skill the family hands back is never run by the loop", async () => {
  const { model } = scripted({
    understand: UNDERSTOOD,
    plan: '{"steps":[{"kind":"skill","skill":"github.merge_pr","input":{"pr":7},"why":"الدمج"}]}',
  });
  const live: LiveSkill[] = [{
    id: "github.merge_pr",
    description: "يدمج طلب تعديل.",
    effect: "write",
    tier: "hand_back",
  }];
  const skills = surface(async () => ({ ok: true, text: "اتدمج" }), live);
  const result = await runStagedLoop({
    request: "ادمج الـ PR",
    skills: skills.skills,
    model,
    skillContext: ctx,
  });

  check(result.status === "handed_back", `expected a hand-back, got ${result.status}`);
  check(skills.calls.length === 0, "a hand-back skill was run by the loop");
  check(result.answer.includes("مش من حقي"), "the hand-back words do not say it is his to do");
  check(!/اتدمج/.test(result.answer), "the hand-back answer claims the merge happened");
});

Deno.test("the surface carries the family's declaration through unchanged", () => {
  const read = liveSkillFromSpec({ id: "calendar.list_events", description: "يقرأ المواعيد", effect: "read" });
  check(read.tier === "act", `a read skill became ${read.tier}`);
  check(read.toolPath === undefined, "a read skill invented a tool path");

  const write = liveSkillFromSpec({
    id: "calendar.create_event",
    description: "ينشئ ميعاد",
    effect: "write",
    requiresApproval: true,
    toolPath: "POST https://www.googleapis.com/calendar/v3/calendars/{id}/events",
  });
  check(write.tier === "ask", `a write skill became ${write.tier}`);
  check(write.toolPath?.includes("calendar/v3"), "the family's tool path was dropped");

  const handed = liveSkillFromSpec({
    id: "github.merge_pr",
    description: "يدمج",
    effect: "write",
    tier: "hand_back",
  });
  check(handed.tier === "hand_back", `a hand_back skill became ${handed.tier}`);
});

Deno.test("the family's declaration decides the tier and the loop never widens it", () => {
  check(declaredTier({ effect: "read" }) === "act", "a plain read skill was not treated as act");
  check(declaredTier({ effect: "write" }) === "ask", "a write effect did not ask");
  check(declaredTier({ effect: "read", requiresApproval: true }) === "ask", "requiresApproval did not ask");
  check(
    declaredTier({ effect: "write", tier: "act" }) === "ask",
    "a write effect ran without asking because a tier said act",
  );
  check(declaredTier({ effect: "write", tier: "approve" }) === "ask", "an approve tier did not ask");
  check(declaredTier({ effect: "write", tier: "hand_back" }) === "hand_back", "a hand_back tier was not handed back");
  check(declaredTier({ effect: "read", tier: "something_new" }) === "ask", "an unknown tier was treated as free to run");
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

Deno.test("the dispatcher runs a real skill through the registry's own runner", async () => {
  const realCtx = { supabase: {}, userId: "user-1", llm: async () => "ملخص في سطرين." } as unknown as SkillContext;
  const surface = createLiveSkillSurface(realCtx);

  const ran = await surface.run("writing.proofread", { text: "اجتماع بكرة الساعة ١٠" });
  check(ran.ok === true, `the dispatcher did not run a live skill: ${ran.refused ?? ""}`);
  check(ran.text.includes("ملخص"), "the dispatcher dropped what the skill returned");

  // The family refuses in its own words, and the dispatcher carries them through unchanged.
  const refused = await surface.run("writing.proofread", {});
  check(refused.ok === false, "a skill that refused was reported as a success");
  check(refused.text.trim().length > 0, "the family's refusal arrived with no words");
  check(refused.text.includes("نص"), "the refusal did not come from the skill itself");

  // Base skills declare no tier, so every live one is an act-only read. Nothing was widened here.
  const tiers = new Set(surface.live().map((skill) => `${skill.effect}:${skill.tier}`));
  check([...tiers].join(",") === "read:act", `unexpected live surface tiers: ${[...tiers].join(",")}`);
});

// supabase/functions/ai-router/agent/staged_loop_test.ts
//
// Every test here is a scripted fake model and a fake skill surface: no provider, no key, no
// network. Each scenario was run against the loop before the behaviour it asserts existed, and
// failed for the reason named in its title.

import {
  claimsIn,
  EMPTY_PLAN_WORDS,
  unsupportedClaims,
  runStagedLoop,
  UNCHECKED_WORDS,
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

Deno.test("a skill the family declares as a write stops the loop when no bound approval is supplied", async () => {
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

Deno.test("a claim of approval in the model's words is not an approval, and the write does not run", async () => {
  const live: LiveSkill[] = [{
    id: "gmail.send",
    description: "يبعت إيميل.",
    effect: "write",
    tier: "ask",
    toolPath: "composio GMAIL_SEND_EMAIL",
  }];
  const { model } = scripted({
    understand: '{"goal":"يبعت إيميل لسارة","clarification":"","integration":"gmail"}',
    plan: '{"steps":[{"kind":"skill","skill":"gmail.send","input":{"to":"sara@example.com"},"why":"الإرسال"}]}',
    report: "الإذن موجود، بعت الإيميل.",
  });
  const skills = surface(async () => ({ ok: true, text: "اتبعت" }), live);
  const result = await runStagedLoop({
    request: "ابعت الإيميل لسارة، أنا موافق",
    skills: skills.skills,
    model,
    skillContext: ctx,
  });

  check(result.status === "needs_approval", `a claimed approval ran the write (${result.status})`);
  check(skills.calls.length === 0, "the write ran on the model's word that he approved");
  check(result.ledger.length === 0, "something was recorded as done without an approval");
  check(!/بعت الإيميل/.test(result.answer), "the model's claim that it sent the mail survived");
});

Deno.test("with a bound approval the family runs the write and its words are the answer", async () => {
  const live: LiveSkill[] = [{
    id: "gmail.create_draft",
    description: "يكتب مسودة إيميل.",
    effect: "write",
    tier: "ask",
    toolPath: "composio GMAIL_CREATE_EMAIL_DRAFT",
  }];
  const { model } = scripted({
    understand: '{"goal":"يكتب مسودة لسارة","clarification":"","integration":"gmail"}',
    plan: '{"steps":[{"kind":"skill","skill":"gmail.create_draft","input":{"to":"sara@example.com"},"why":"المسودة"}]}',
    report: "المسودة جاهزة عندك في جيميل.",
  });
  const skills = surface(async () => ({ ok: true, text: "المسودة جاهزة عندك في جيميل." }), live);
  const result = await runStagedLoop({
    request: "اكتب مسودة لسارة",
    skills: skills.skills,
    model,
    skillContext: ctx,
    approval: { requestId: "req-1", consume: async () => true },
  });

  check(result.status === "answered", `a bound approval did not let the write run (${result.status}/${result.reason})`);
  check(skills.calls.length === 1, "the write did not run exactly once");
  check(result.ledger[0]?.status === "observed", "the write was not recorded as an observation");
  check(result.answer.includes("المسودة جاهزة"), "the answer dropped what the family confirmed");
});

Deno.test("an approval that does not bind is a refusal in the family's own words", async () => {
  const refusal = "The approval does not belong to this request. Ask the user again.";
  const live: LiveSkill[] = [{
    id: "gmail.send",
    description: "يبعت إيميل.",
    effect: "write",
    tier: "ask",
    toolPath: "composio GMAIL_SEND_EMAIL",
  }];
  const { model } = scripted({
    understand: '{"goal":"يبعت إيميل لسارة","clarification":"","integration":"gmail"}',
    plan: '{"steps":[{"kind":"skill","skill":"gmail.send","input":{"to":"sara@example.com"},"why":"الإرسال"}]}',
  });
  const skills = surface(async () => ({ ok: false, text: refusal, refused: "approval_not_bound" }), live);
  const result = await runStagedLoop({
    request: "ابعت الإيميل لسارة",
    skills: skills.skills,
    model,
    skillContext: ctx,
    approval: { requestId: "req-1", consume: async () => true },
  });

  check(result.status === "refused", `an unbound approval was reported as ${result.status}`);
  check(result.reason === "permission_refused", `unexpected reason: ${result.reason}`);
  check(result.answer.includes(refusal), "the refusal does not carry the family's own sentence");
  check(!/اتبعت|تم الإرسال/.test(result.answer), "an unbound approval still claimed the send");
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

Deno.test("an Arabic negation is not a claim that it happened, and a real claim still is", () => {
  check(claimsIn("وما اتبعتش حاجة.").length === 0, "a joined و negation was read as a send claim");
  check(claimsIn("مبعتش الإيميل، ولم أحذف حاجة.").length === 0, "a dialect negation was read as a claim");
  check(claimsIn("فما مسحتش الملف، وما حجزتش.").length === 0, "a joined ف negation was read as a claim");
  check(claimsIn("بعت الإيميل لسارة.").includes("sent"), "a real send claim stopped counting as one");
  check(claimsIn("حذفت الملف من الدرايف.").includes("deleted"), "a real delete claim stopped counting as one");
});

Deno.test("a promise cannot be made on a turn where nothing ran, and can be made on one where a tool returned ok", () => {
  // The rule sentence in state_claim_rule.ts now says a promise is allowed only when a tool result in
  // this turn says the thing was recorded. This is that decision, made on the fact - is there an
  // observation - rather than on how the sentence is phrased. Three cases: nothing ran, a tool
  // returned ok, and a tool failed. Only the second may promise.
  const promise = "هفكرك بعد دقيقتين.";
  check(unsupportedClaims(promise, []).includes("created"), "a promise with nothing behind it counted as supported");
  const observed = [{ step: 1, action: "task.create", status: "observed" as const, evidence: ["created" as const], words: "ok", files: [], refs: [], ms: 0 }];
  check(unsupportedClaims(promise, observed).length === 0, "a promise after a tool returned ok was still called unsupported");
  const failed = [{ ...observed[0], status: "failed" as const, evidence: [] }];
  check(unsupportedClaims(promise, failed).includes("created"), "a failed tool was read as permission to promise");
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

Deno.test("a delete is allowed to plan and stops at a strict confirmation naming the exact object", async () => {
  const live: LiveSkill[] = [{
    id: "gmail.delete_message",
    description: "يمسح رسالة.",
    effect: "write",
    tier: "ask",
    toolPath: "composio GMAIL_DELETE_MESSAGE",
  }];
  const { model } = scripted({
    understand: '{"goal":"يمسح الرسالة اللي بعتها لسارة","clarification":"","integration":"gmail"}',
    plan:
      '{"steps":[{"kind":"skill","skill":"gmail.delete_message","input":{"message_id":"18f2c9","subject":"تقرير ديسمبر","to":"sara@example.com"},"why":"المسح"}]}',
  });
  const skills = surface(async () => ({ ok: true, text: "اتمسحت" }), live);
  const result = await runStagedLoop({
    request: "امسح الرسالة اللي بعتها لسارة يوم ٥ ديسمبر",
    skills: skills.skills,
    model,
    skillContext: ctx,
  });

  check(result.status === "needs_approval", `a delete did not stop for a strict confirmation (${result.status}/${result.reason})`);
  check(skills.calls.length === 0, "the delete ran before he confirmed it");
  check(result.approval?.input.message_id === "18f2c9", "the object he approves does not keep the exact id");
  check(result.answer.includes("تقرير ديسمبر"), "the words he confirms do not name the object he knows");
  check(result.answer.includes("مش هينفع أرجّعها"), "the confirmation does not say it cannot be undone");
  check(result.answer.includes("موافقة صريحة"), "the confirmation does not ask for a specific yes");
  check(result.answer.includes("- الرسالة: تقرير ديسمبر"), "the confirmation does not name the message in his words");
  check(!result.answer.includes("message_id"), "the confirmation printed a raw field name at him");
  check(!/(?<![\p{L}])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{6,}(?![\p{L}])/u.test(result.answer), "the confirmation printed a bare identifier at him");
  check(result.ledger.length === 0, "nothing may be recorded as done before the confirmation");
});

Deno.test("a destructive step that names its object only by an identifier asks, and offers no card", async () => {
  const live: LiveSkill[] = [{
    id: "gmail.delete_message",
    description: "يمسح رسالة.",
    effect: "write",
    tier: "ask",
    toolPath: "composio GMAIL_DELETE_MESSAGE",
  }];
  const { model } = scripted({
    understand: '{"goal":"يمسح الرسالة","clarification":"","integration":"gmail"}',
    plan: '{"steps":[{"kind":"skill","skill":"gmail.delete_message","input":{"message_id":"18f2c9"},"why":"المسح"}]}',
  });
  const skills = surface(async () => ({ ok: true, text: "اتمسحت" }), live);
  const result = await runStagedLoop({
    request: "امسح الرسالة اللي بعتها لسارة",
    skills: skills.skills,
    model,
    skillContext: ctx,
  });

  check(result.status === "needs_clarification", `an id-only delete was offered as ${result.status}`);
  check(result.approval === undefined, "the loop offered an approval on an identifier he cannot read");
  check(!result.answer.includes("18f2c9"), "the question printed the identifier at him");
  check(skills.calls.length === 0, "the delete ran on an id he never saw named");
  check(result.ledger.length === 0, "something was recorded as done without an approval");
});

Deno.test("credentials and settings are still handed back, untouched by the rule change", async () => {
  const { model, calls } = scripted({ understand: '{"goal":"يغيّر كلمة السر","clarification":"","integration":"gmail"}' });
  const skills = surface();
  const result = await runStagedLoop({
    request: "غيّر كلمة السر بتاعة الجيميل",
    skills: skills.skills,
    model,
    skillContext: ctx,
  });

  check(result.status === "handed_back", `expected a hand-back, got ${result.status}`);
  check(result.rule === "gmail.account", `unexpected rule: ${result.rule}`);
  check(calls.length === 1, "the loop planned a step for something it may never do");
  check(skills.calls.length === 0, "the loop ran a skill on a hand-back request");
});

Deno.test("a partial turn cannot report success and cannot omit the failure", async () => {
  const { model } = scripted({
    understand: UNDERSTOOD,
    plan: '{"steps":[' +
      '{"kind":"skill","skill":"writing.proofread","input":{"text":"أ"},"why":"1"},' +
      '{"kind":"skill","skill":"writing.proofread","input":{"text":"ب"},"why":"2"}]}',
    report: "تم كل حاجة بنجاح.",
  });
  let call = 0;
  const skills = surface(async () => {
    call += 1;
    return call === 1 ? { ok: true, text: "الملخص جاهز." } : { ok: false, text: "تعذّر تنفيذ المهارة (boom).", refused: "skill_failed" };
  });
  const result = await runStagedLoop({
    request: "لخص الاتنين",
    skills: skills.skills,
    model,
    skillContext: ctx,
  });

  check(!result.answer.includes("تم كل حاجة بنجاح"), "a blanket success claim survived a failed step");
  check(/(?:معلش|آسف|أسف)/u.test(result.answer), "the answer does not apologise for the failure");
  check(result.answer.includes("boom"), "the answer omits what failed and why");
  check(/اترجع/u.test(result.answer), "the answer does not say whether it was reverted");
  check(result.answer.includes("writing.proofread"), "the answer does not say what was actually done");
  check(result.status === "failed", `a partial turn was reported as ${result.status}`);
});

Deno.test("a partial turn whose report leaves the failure out gets the loop's own failure words", async () => {
  const { model } = scripted({
    understand: UNDERSTOOD,
    plan: '{"steps":[{"kind":"skill","skill":"writing.proofread","input":{"text":"أ"},"why":"1"}]}',
    report: "الملخص جاهز عندك.",
  });
  const skills = surface(async () => ({ ok: false, text: "تعذّر تنفيذ المهارة (boom).", refused: "skill_failed" }));
  const result = await runStagedLoop({
    request: "لخص النص",
    skills: skills.skills,
    model,
    skillContext: ctx,
  });

  check(/(?:معلش|آسف|أسف)/u.test(result.answer), "the answer does not apologise for the failure");
  check(result.answer.includes("boom"), "the answer omits what failed and why");
  check(/اترجع/u.test(result.answer), "the answer does not say whether it was reverted");
  check(result.status === "failed", `a turn with a failed step was reported as ${result.status}`);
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
  // The skill id is machinery, and the owner's rule is that the person never reads machinery in a
  // failure sentence. The id stays in the stage note; the answer is the one sentence.
  check(!result.answer.includes("design.website"), `the refusal named the skill it refused: ${result.answer}`);
  check(result.answer === "مش قادر أخطط للطلب دلوقتي. ما اتعملش أي حاجة.", `the plan-failure sentence changed: ${result.answer}`);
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
  check(liveSkills().length === live.length, "the surface and liveSkills() disagree");
  // This test used to name design.website as the catalog-only skill. That list is empty on purpose
  // now (all.ts): its four entries pointed at workers this tree does not have. So the assertion is
  // the invariant rather than one id - nothing on that list may be offered, and a non-live id must
  // be refused rather than run - and it holds whether the list is empty or grows again.
  for (const id of blocked) {
    check(!live.includes(id), `a catalog-only skill is offered to the planner: ${id}`);
  }

  const refused = await surface.run(blocked[0] ?? "design.website", {});
  check(refused.ok === false && refused.refused === "not_live", "a non-live skill was allowed to run by id");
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

  // The families now declare tiers of their own (the tier-adoption pass), so the invariant is that
  // the surface carries those declarations through and widens nothing: a write skill never comes
  // out as `act`, and a family's hand_back is still a hand_back.
  const widened = surface.live().filter((skill) => skill.effect === "write" && skill.tier === "act");
  check(widened.length === 0, `a write skill was widened to act: ${widened.map((skill) => skill.id).join(", ")}`);
  const declared = surface.live().filter((skill) => skill.tier === "hand_back").map((skill) => skill.id);
  check(declared.length > 0, "the surface dropped every family hand_back tier");
  check(
    declared.every((id) => blockedSkills().every((blocked) => blocked.id !== id)),
    "a catalog-only skill reached the live surface",
  );
});

Deno.test("a plan with no steps asks one question instead of reporting on nothing", async () => {
  // Found in the failure matrix: verify passed with missing=[] and report ran on factsFor([]), so a
  // report with nothing behind it shipped. The loop now stops before the report stage.
  const { model, calls } = scripted({
    understand: UNDERSTOOD,
    plan: '{"steps":[]}',
    report: "تقرير ما ينفعش يتكتب هنا",
  });
  const skills = surface();
  const result = await runStagedLoop({
    request: "لخص لي: اجتماع بكرة الساعة ١٠",
    today: "2026-12-10",
    skillContext: ctx,
    model,
    skills: skills.skills,
  });
  check(result.status === "needs_clarification", `expected a question, got ${result.status}`);
  check(result.reason === "empty_plan", `expected empty_plan, got ${result.reason}`);
  check(result.answer.includes("ما اتعملش أي حاجة"), "the answer must say nothing ran");
  check(result.answer.includes("قولها لي في سطر"), "the answer must ask the one short question");
  check(calls.every((call) => call.stage !== "report"), "the report stage must not run");
  check(skills.calls.length === 0, "no skill may run");
  check(result.ledger.length === 0, "the ledger stays empty");
});

Deno.test("a chat message with an empty plan is answered as chat, not with the system sentence", async () => {
  // The owner's rule: the chat keeps talking to him normally while it hands work to agents.
  const { model, calls } = scripted({
    understand: '{"goal":"يسلم ويسأل عن اليوم","clarification":"","integration":null}',
    plan: '{"steps":[]}',
    report: "أهلاً يا صاحبي، يومي ماشي، وإنت عامل إيه؟",
  });
  const skills = surface();
  const result = await runStagedLoop({
    request: "إزيك عامل إيه النهاردة",
    today: "2026-12-10",
    skillContext: ctx,
    model,
    skills: skills.skills,
  });
  check(result.status === "answered", `expected an answer, got ${result.status}`);
  check(result.answer.includes("عامل إيه"), `the model's words must be the reply, got: ${result.answer}`);
  check(!result.answer.includes("ما اتعملش أي حاجة"), "a chat message must not get the system sentence");
  check(skills.calls.length === 0, "no skill may run");
  check(calls.filter((call) => call.stage === "report").length === 1, "one tools-free answering call");
});

Deno.test("an action request with an empty plan gets the plain sentence instead of an answer", async () => {
  const { model } = scripted({
    understand: UNDERSTOOD,
    plan: '{"steps":[]}',
    report: "ما ينفعش يوصل هنا",
  });
  const skills = surface();
  const result = await runStagedLoop({
    request: "ابعت الملف ده على الإيميل",
    today: "2026-12-10",
    skillContext: ctx,
    model,
    skills: skills.skills,
  });
  check(result.status === "needs_clarification", `expected a question, got ${result.status}`);
  check(result.answer === EMPTY_PLAN_WORDS, `expected the sentence, got: ${result.answer}`);
});

Deno.test("a plan that searches for a bare generic word asks instead of searching", async () => {
  // The live complaint: "ابحث لي عن منافس ليا" was searched as the literal word "منافس".
  const { model } = scripted({
    understand: '{"goal":"يبحث عن منافس","clarification":"","integration":"web"}',
    plan: '{"steps":[{"kind":"skill","skill":"research.deep_search","input":{"query":"منافس"},"why":"البحث"}]}',
    report: "ما ينفعش يوصل هنا",
  });
  const searchSkill: LiveSkill = { id: "research.deep_search", description: "بحث معمّق", effect: "read", tier: "act" };
  const skills = surface(async () => ({ ok: true, text: "نتائج" }), [searchSkill]);
  const result = await runStagedLoop({
    request: "ابحث لي عن منافس ليا",
    today: "2026-12-10",
    skillContext: ctx,
    model,
    skills: skills.skills,
  });
  check(result.status === "needs_clarification", `expected a question, got ${result.status}`);
  check(result.reason === "search_needs_subject", `expected search_needs_subject, got ${result.reason}`);
  check(result.answer.includes("منافس في إيه بالظبط"), `expected the competitor question, got: ${result.answer}`);
  check(skills.calls.length === 0, "the search must not run");
});

Deno.test("a plan that searches for a named subject still runs", async () => {
  const { model } = scripted({
    understand: '{"goal":"يبحث عن منافس لتطبيق رفيق","clarification":"","integration":"web"}',
    plan: '{"steps":[{"kind":"skill","skill":"research.deep_search","input":{"query":"منافس تطبيق رفيق"},"why":"البحث"}]}',
    report: "لقيت ثلاثة منافسين.",
  });
  const searchSkill: LiveSkill = { id: "research.deep_search", description: "بحث معمّق", effect: "read", tier: "act" };
  const skills = surface(async () => ({ ok: true, text: "نتائج" }), [searchSkill]);
  const result = await runStagedLoop({
    request: "ابحث لي عن منافس لتطبيق رفيق",
    today: "2026-12-10",
    skillContext: ctx,
    model,
    skills: skills.skills,
  });
  check(result.status === "answered", `expected an answer, got ${result.status}`);
  check(skills.calls.length === 1, "the named search must run");
});

Deno.test("a live question with an empty plan says it could not check, and invents nothing", async () => {
  // The plan ran no step, so nothing was verified: answering a price or a nearby place from memory
  // would present an old fact as today's.
  for (const request of ["فين أقرب مطعم ليا", "كام سعر الاشتراك دلوقتي"]) {
    const { model, calls } = scripted({
      understand: '{"goal":"يسأل سؤال محتاج تأكيد","clarification":"","integration":null}',
      plan: '{"steps":[]}',
      report: "أقرب مطعم على بعد ٣٠٠ متر، والاشتراك بـ٩٩ جنيه.",
    });
    const skills = surface();
    const result = await runStagedLoop({
      request,
      today: "2026-12-10",
      skillContext: ctx,
      model,
      skills: skills.skills,
    });
    check(result.answer === UNCHECKED_WORDS, `expected the honest gap for "${request}", got: ${result.answer}`);
    check(result.answer.includes("مش هخمّن"), "the answer must refuse to guess");
    check(!result.answer.includes("٣٠٠ متر") && !result.answer.includes("٩٩"), "no invented figure may reach the answer");
    check(skills.calls.length === 0, "no skill may run");
    check(calls.every((call) => call.stage !== "report"), "no tools-free answering call for a live question");
  }
});

Deno.test("the same live question with a plan that searched is answered normally", async () => {
  const { model } = scripted({
    understand: '{"goal":"يسأل عن سعر الاشتراك","clarification":"","integration":"web"}',
    plan: '{"steps":[{"kind":"skill","skill":"research.deep_search","input":{"query":"سعر اشتراك سولي"},"why":"البحث"}]}',
    report: "الاشتراك بـ٩٩ جنيه في الشهر، حسب الصفحة الرسمية.",
  });
  const searchSkill: LiveSkill = { id: "research.deep_search", description: "بحث معمّق", effect: "read", tier: "act" };
  const skills = surface(async () => ({ ok: true, text: "٩٩ جنيه شهريًا" }), [searchSkill]);
  const result = await runStagedLoop({
    request: "كام سعر الاشتراك دلوقتي",
    today: "2026-12-10",
    skillContext: ctx,
    model,
    skills: skills.skills,
  });
  check(result.status === "answered", `expected an answer, got ${result.status}`);
  check(result.answer.includes("٩٩"), "a searched answer may state the figure");
});

// Rows 15-19. Five Arabic sentences in one file, each the only thing a person reads when the turn
// cannot finish. Nothing named any of them, so any rewrite of the block could have changed what he
// reads with every test still green. The clock and the caps are injectable, so each is pinned on its
// own branch rather than by waiting for a real timeout.
const READ_STEP = '{"steps":[{"kind":"skill","skill":"writing.proofread","input":{"text":"اجتماع بكرة"},"why":"التلخيص"}]}';

Deno.test("row 16: the wall clock that has already run out says nothing was done", async () => {
  const { model, calls } = scripted({ understand: UNDERSTOOD, plan: READ_STEP });
  const skills = surface();
  const result = await runStagedLoop({
    request: "لخص لي اجتماع بكرة",
    skills: skills.skills,
    model,
    skillContext: ctx,
    caps: { wallClockMs: 0 },
  });
  check(result.status === "failed" && result.reason === "timed_out", `got ${result.status}/${result.reason}`);
  check(result.answer.startsWith("الوقت خلص قبل ما أبدأ. ما اتعملش أي حاجة."), `wrong sentence: ${result.answer}`);
  check(calls.length === 0, "the model was called after the clock had already run out");
  check(result.ledger.length === 0, "something was recorded as done with no time to do it");
});

Deno.test("row 15: the wall clock that runs out mid-turn says what it got to", async () => {
  let clock = 0;
  const { model } = scripted({ understand: UNDERSTOOD, plan: READ_STEP }, {
    onCall: (call) => { if (call.stage === "plan") clock = 10_000; },
  });
  const skills = surface();
  const result = await runStagedLoop({
    request: "لخص لي اجتماع بكرة",
    skills: skills.skills,
    model,
    skillContext: ctx,
    caps: { wallClockMs: 500 },
    now: () => clock,
  });
  check(result.status === "failed" && result.reason === "timed_out", `got ${result.status}/${result.reason}`);
  check(result.answer.startsWith("الوقت خلص في نص الشغل."), `wrong sentence: ${result.answer}`);
  check(skills.calls.length === 0, "a step ran after the clock ran out");
});

Deno.test("row 17: the action cap names the cap and stops before the step that would exceed it", async () => {
  const { model } = scripted({
    understand: UNDERSTOOD,
    plan: '{"steps":[{"kind":"skill","skill":"writing.proofread","input":{"text":"أ"},"why":"الأولى"},{"kind":"skill","skill":"writing.proofread","input":{"text":"ب"},"why":"التانية"}]}',
  });
  const skills = surface();
  const result = await runStagedLoop({
    request: "لخص لي حاجتين",
    skills: skills.skills,
    model,
    skillContext: ctx,
    caps: { actions: 1 },
  });
  check(result.status === "failed" && result.reason === "action_cap", `got ${result.status}/${result.reason}`);
  check(result.answer.startsWith("وقفت عند الحد الأقصى للخطوات (1)."), `wrong sentence: ${result.answer}`);
  check(skills.calls.length === 1, `the cap ran ${skills.calls.length} steps, not 1`);
});

Deno.test("row 18: the model-call cap in understand and in plan each say what did not happen", async () => {
  const none = await runStagedLoop({
    request: "لخص لي اجتماع بكرة",
    skills: surface().skills,
    model: scripted({ understand: UNDERSTOOD, plan: READ_STEP }).model,
    skillContext: ctx,
    caps: { modelCalls: 0 },
  });
  check(none.status === "failed" && none.reason === "model_cap", `understand cap: ${none.status}/${none.reason}`);
  check(none.answer.startsWith("مش قادر أفهم الطلب دلوقتي. ما اتعملش أي حاجة، وجرب تبعته تاني."), `wrong sentence: ${none.answer}`);

  const planCap = await runStagedLoop({
    request: "لخص لي اجتماع بكرة",
    skills: surface().skills,
    model: scripted({ understand: UNDERSTOOD, plan: READ_STEP }).model,
    skillContext: ctx,
    caps: { modelCalls: 1 },
  });
  check(planCap.status === "failed" && planCap.reason === "model_cap", `plan cap: ${planCap.status}/${planCap.reason}`);
  check(planCap.answer.startsWith("مش قادر أخطط للطلب دلوقتي. ما اتعملش أي حاجة."), `wrong sentence: ${planCap.answer}`);
});

Deno.test("row 19: a planner that throws answers in the same words as a cap, and runs nothing", async () => {
  const { model } = scripted({ understand: UNDERSTOOD });
  const skills = surface();
  const result = await runStagedLoop({
    request: "لخص لي اجتماع بكرة",
    skills: skills.skills,
    model,
    skillContext: ctx,
  });
  check(result.status === "failed" && result.reason === "plan_failed", `got ${result.status}/${result.reason}`);
  check(result.answer.startsWith("مش قادر أخطط للطلب دلوقتي. ما اتعملش أي حاجة."), `wrong sentence: ${result.answer}`);
  check(skills.calls.length === 0, "a skill ran after the planner threw");
});

// Row 23: a skill that throws. The throw used to escape the loop, so the turn died with a generic
// sentence and the person lost any account of what had already been done. It is now a failed step
// like any other, and the skill's own error text never reaches him.
Deno.test("row 23: a skill that throws is a failed step, and its own error text stays out of the answer", async () => {
  const { model } = scripted({
    understand: UNDERSTOOD,
    plan: '{"steps":[{"kind":"skill","skill":"writing.proofread","input":{"text":"أ"},"why":"الأولى"}]}',
    report: "تم.",
  });
  const skills = surface(async () => {
    throw new Error("TypeError: Cannot read properties of undefined (reading 'id')");
  });
  const result = await runStagedLoop({
    request: "لخص لي النص",
    skills: skills.skills,
    model,
    skillContext: ctx,
  });

  check(result.ledger.length === 1, `the throwing step left ${result.ledger.length} ledger entries`);
  check(result.ledger[0].status === "failed", "a step that threw was recorded as something other than failed");
  check(!/TypeError|Cannot read properties/.test(result.answer), `the skill's own error text reached the answer: ${result.answer}`);
  check(result.status === "failed", `a thrown step ended the turn as ${result.status}`);
});

// Row 6: a plan that names a skill which is not live. The sentence used to carry the parser's own
// words in brackets - `(step 1 names "gmail.send", which is not a live skill)` - so the person read
// the skill id and the loop's internal step numbering. One failure, one sentence; the token stays in
// the stage note where the log can read it.
Deno.test("row 6: a planner that names a skill which is not live says one sentence, and the token stays in the log", async () => {
  const { model } = scripted({
    understand: UNDERSTOOD,
    plan: '{"steps":[{"kind":"skill","skill":"gmail.send","input":{"to":"sara@example.com"},"why":"الإرسال"}]}',
  });
  const skills = surface();
  const notes: string[] = [];
  const result = await runStagedLoop({
    request: "ابعت إيميل لسارة",
    skills: skills.skills,
    model,
    skillContext: ctx,
    log: (row) => { if (row.note) notes.push(String(row.note)); },
  });

  check(result.status === "failed" && result.reason === "plan_failed", `got ${result.status}/${result.reason}`);
  check(
    result.answer === "مش قادر أخطط للطلب دلوقتي. ما اتعملش أي حاجة.",
    `the plan-failure sentence changed: ${result.answer}`,
  );
  check(!/gmail\.send|step 1|not a live skill/i.test(result.answer), `the parser's own words reached the person: ${result.answer}`);
  check(notes.some((note) => /gmail\.send/.test(note)), `the skill id left no trace in the log: ${notes.join(" | ")}`);
  check(skills.calls.length === 0, "a skill ran after the plan was refused");
});

// Row 13: the report stage throws after the tools ran. The evidence is in hand and the turn has no
// answer, which used to end the turn on the account of what ran. It now spends exactly one shorter
// call trying to write the answer first, and only then falls back.
Deno.test("row 13: a report that throws after the tools ran gets one shorter attempt, then the account", async () => {
  let reports = 0;
  const prompts: string[] = [];
  const model: LoopModel = async (call) => {
    if (call.stage === "understand") return UNDERSTOOD;
    if (call.stage === "plan") return '{"steps":[{"kind":"skill","skill":"writing.proofread","input":{"text":"أ"},"why":"التلخيص"}]}';
    if (call.stage === "report") {
      reports += 1;
      prompts.push(call.messages[0].content);
      if (reports === 1) throw new Error("provider 500");
      return "ملخص في سطرين من اللي رجع.";
    }
    throw new Error(`unexpected stage ${call.stage}`);
  };
  const skills = surface();
  const notes: string[] = [];
  const result = await runStagedLoop({
    request: "لخص النص",
    skills: skills.skills,
    model,
    skillContext: ctx,
    log: (row) => { if (row.note) notes.push(String(row.note)); },
  });

  check(reports === 2, `the report was asked ${reports} times, not twice`);
  check(result.status === "answered", `a turn whose retry answered ended as ${result.status}`);
  check(result.answer === "ملخص في سطرين من اللي رجع.", `the retry's words were not the answer: ${result.answer}`);
  check(prompts[1].length < prompts[0].length, "the retry asked the same long prompt, not a shorter one");
  check(notes.some((note) => note.includes("retried_after")), `the retry left no trace in the log: ${notes.join(" | ")}`);
});

Deno.test("row 13: a report that throws twice tells him what ran, and claims nothing", async () => {
  let reports = 0;
  const model: LoopModel = async (call) => {
    if (call.stage === "understand") return UNDERSTOOD;
    if (call.stage === "plan") return '{"steps":[{"kind":"skill","skill":"writing.proofread","input":{"text":"أ"},"why":"التلخيص"}]}';
    if (call.stage === "report") {
      reports += 1;
      throw new Error("provider 500");
    }
    throw new Error(`unexpected stage ${call.stage}`);
  };
  const skills = surface();
  const result = await runStagedLoop({ request: "لخص النص", skills: skills.skills, model, skillContext: ctx });

  check(reports === 2, `the report was asked ${reports} times, so the retry is not bounded to one`);
  check(result.status === "failed" && result.reason === "report_failed", `got ${result.status}/${result.reason}`);
  check(result.answer.startsWith("مش هأقول إني عملت حاجة من غير دليل عليها."), `the fallback is not the account: ${result.answer}`);
  check(result.answer.includes("اللي حصل فعلاً"), "the fallback does not say what actually happened");
});

// Rows 25 and 26: the two endings that are neither a success nor a plain failure. Row 25 is a skill
// that refuses because there is no channel to do the work on; row 26 is a skill that prepared
// something and needs his yes. Neither sentence was named by a test.
Deno.test("row 25: a refusal for no channel says what it could not do and never claims success", async () => {
  const words = "مفيش قناة مربوطة أقدر أبعت منها.";
  const live: LiveSkill[] = [{
    id: "gmail.send",
    description: "يبعت إيميل.",
    effect: "write",
    tier: "ask",
    toolPath: "composio GMAIL_SEND_EMAIL",
  }];
  const { model } = scripted({
    understand: '{"goal":"يبعت إيميل","clarification":"","integration":"gmail"}',
    plan: '{"steps":[{"kind":"skill","skill":"gmail.send","input":{"to":"sara@example.com"},"why":"الإرسال"}]}',
  });
  const skills = surface(async () => ({ ok: false, text: words, refused: "not_connected" }), live);
  const result = await runStagedLoop({
    request: "ابعت الإيميل",
    skills: skills.skills,
    model,
    skillContext: ctx,
    approval: { requestId: "req-1", consume: async () => true },
  });

  check(result.status === "failed" && result.reason === "no_channel", `got ${result.status}/${result.reason}`);
  check(result.answer.includes(words), "the family's own words about the missing channel were dropped");
  check(result.answer.includes("ما اتنفّذش حاجة، ومش هعتبرها نجحت."), `the sentence about nothing running is missing: ${result.answer}`);
  check(!/اتبعت|تم الإرسال/.test(result.answer), "a refused send was reported as done");
});

Deno.test("row 26: a prepared draft asks for his yes, carries the words, and names the exact step", async () => {
  const draft = "المسودة: الاجتماع تمام بكرة.";
  const live: LiveSkill[] = [{
    id: "gmail.create_draft",
    description: "يكتب مسودة.",
    effect: "write",
    tier: "ask",
    toolPath: "composio GMAIL_CREATE_EMAIL_DRAFT",
  }];
  const { model } = scripted({
    understand: '{"goal":"يكتب مسودة","clarification":"","integration":"gmail"}',
    plan: '{"steps":[{"kind":"skill","skill":"gmail.create_draft","input":{"to":"sara@example.com"},"why":"المسودة"}]}',
  });
  const skills = surface(async () => ({ ok: true, text: draft, data: { needsUser: "approve" } }), live);
  const result = await runStagedLoop({
    request: "اكتب مسودة لسارة",
    skills: skills.skills,
    model,
    skillContext: ctx,
    approval: { requestId: "req-1", consume: async () => true },
  });

  check(result.status === "needs_approval", `got ${result.status}/${result.reason}`);
  check(result.answer.includes(draft), "the draft he is being asked about is not in the words he reads");
  check(result.answer.includes("لو موافق على ده بالظبط، قول لي وأنا أكمّل."), `the yes sentence is missing: ${result.answer}`);
  check(result.approval?.skill === "gmail.create_draft", "the approval does not name the exact skill");
  check(result.approval?.tool === "composio GMAIL_CREATE_EMAIL_DRAFT", "the approval does not name the exact call");
});

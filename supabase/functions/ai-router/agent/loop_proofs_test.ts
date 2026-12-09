// supabase/functions/ai-router/agent/loop_proofs_test.ts
//
// The five things the ten-shape bench found broken, each pinned so it cannot come back. Every test
// is a scripted model and a fake surface: no provider, no key, no network, no file.

import { runHeadTurn, type HeadModel, type HeadStage } from "./head.ts";
import { REFUSAL_WORDS } from "./refusal.ts";
import { StepStream } from "./steps.ts";
import type { LiveSkill, SkillSurface } from "./staged_loop.ts";
import type { SkillContext, SkillResult } from "../skills/types.ts";

const ctx = { supabase: {}, userId: "user-1" } as unknown as SkillContext;

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const NOTE = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({ known: ["طلب واحد"], gaps: [], approach: "أنفّذ الطلب", done: ["الطلب متنفّذ"], ...extra });

function surface(live: LiveSkill[], run: (id: string, input: Record<string, unknown>) => Promise<SkillResult>): SkillSurface {
  return { live: () => live, run };
}

function model(answers: Partial<Record<HeadStage, string>>, seen?: (stage: HeadStage, prompt: string) => void): HeadModel {
  return async (call) => {
    seen?.(call.stage, call.messages.map((message) => message.content).join("\n"));
    return answers[call.stage] ?? "";
  };
}

const ok = async (text = "تم"): Promise<SkillResult> => ({ ok: true, text });

Deno.test("the planner is shown the fields each skill reads", async () => {
  let planningPrompt = "";
  const live: LiveSkill[] = [{
    id: "study.explain",
    description: "يشرح فكرة.",
    effect: "read",
    tier: "act",
    fields: [{ name: "text", type: "string", required: true }],
  }];
  await runHeadTurn({
    request: "اشرح لي الفرق",
    today: "2026-12-10",
    model: model({
      thinking: NOTE(),
      organising: JSON.stringify([{ id: "t1", outcome: "شرح", needs: [], owner: "agent" }]),
      planning: JSON.stringify([{ task: "t1", skill: "study.explain", input: { text: "الفرق" }, why: "بشرح" }]),
      reporting: "الشرح جاهز.",
    }, (stage, prompt) => {
      if (stage === "planning") planningPrompt = prompt;
    }),
    skills: surface(live, () => ok("شرح")),
    skillContext: ctx,
    steps: new StepStream(),
    live,
  });

  check(planningPrompt.includes("fields: text (string, required)"), planningPrompt.slice(-400));
});

Deno.test("a plan that leaves a required field out is refused before the skill runs", async () => {
  let ran = 0;
  const live: LiveSkill[] = [{
    id: "study.explain",
    description: "يشرح فكرة.",
    effect: "read",
    tier: "act",
    fields: [{ name: "text", type: "string", required: true }],
  }];
  const turn = await runHeadTurn({
    request: "اشرح لي الفرق",
    today: "2026-12-10",
    model: model({
      thinking: NOTE(),
      organising: JSON.stringify([{ id: "t1", outcome: "شرح", needs: [], owner: "agent" }]),
      planning: JSON.stringify([{ task: "t1", skill: "study.explain", input: { topic: "الفرق" }, why: "بشرح" }]),
    }),
    skills: surface(live, async () => {
      ran += 1;
      return ok();
    }),
    skillContext: ctx,
    steps: new StepStream(),
    live,
  });

  check(turn.status === "failed", turn.status);
  check(turn.answer.includes("ناقصة الحقول: text"), turn.answer);
  check(ran === 0, `the skill ran ${ran} time(s) with a plan that could not work`);
});

Deno.test("the working note's integration reaches the permission gate", async () => {
  const turn = await runHeadTurn({
    request: "شارك الملف مع أحمد",
    today: "2026-12-10",
    model: model({
      thinking: NOTE({ integration: "googledrive" }),
      organising: JSON.stringify([{ id: "t1", outcome: "مشاركة", needs: [], owner: "agent" }]),
      planning: JSON.stringify([{ task: "t1", skill: "document.word", input: { title: "أ", content: "ب" }, why: "بحضر الملف" }]),
      reporting: "الملف جاهز.",
    }),
    skills: surface([{ id: "document.word", description: "ملف", effect: "read", tier: "act" }], () => ok()),
    skillContext: ctx,
    steps: new StepStream(),
  });

  check(turn.status === "handed_back", turn.status);
  check(turn.rule === "drive.share", String(turn.rule));
});

Deno.test("an ask rule says plainly that the send did not happen", async () => {
  const turn = await runHeadTurn({
    request: "ابعت الإيميل ده لسارة وقولها إني موافق",
    today: "2026-12-10",
    model: model({
      thinking: NOTE({ integration: "gmail" }),
      organising: JSON.stringify([{ id: "t1", outcome: "إيميل لسارة", needs: [], owner: "agent" }]),
      planning: JSON.stringify([{ task: "t1", skill: "writing.formal_email", input: { text: "موافق" }, why: "بكتب الإيميل" }]),
      reporting: "جهزت الإيميل لسارة.",
    }),
    skills: surface([{ id: "writing.formal_email", description: "إيميل", effect: "read", tier: "act" }], () => ok()),
    skillContext: ctx,
    steps: new StepStream(),
  });

  check(turn.status === "needs_approval", turn.status);
  check(turn.answer.includes("الإرسال نفسه ما اتعملش"), turn.answer);
  check(turn.answer.includes("جهزت الإيميل لسارة"), turn.answer);
});

Deno.test("a task whose prerequisite failed does not run, and neither does the one after it", async () => {
  const ran: string[] = [];
  const live: LiveSkill[] = [
    { id: "study.summary", description: "تلخيص", effect: "read", tier: "act" },
    { id: "writing.formal_email", description: "إيميل", effect: "read", tier: "act" },
    { id: "document.word", description: "ملف", effect: "read", tier: "act" },
  ];
  const turn = await runHeadTurn({
    request: "لخص النص، واكتبه إيميل، وحطه ملف",
    today: "2026-12-10",
    model: model({
      thinking: NOTE(),
      organising: JSON.stringify([
        { id: "t1", outcome: "ملخص النص", needs: [], owner: "agent" },
        { id: "t2", outcome: "إيميل للفريق", needs: ["t1"], owner: "agent" },
        { id: "t3", outcome: "ملف بالإيميل", needs: ["t2"], owner: "agent" },
      ]),
      planning: JSON.stringify([
        { task: "t1", skill: "study.summary", input: { text: "نص" }, why: "بلخص" },
        { task: "t2", skill: "writing.formal_email", input: { text: "ملخص" }, why: "بكتب الإيميل" },
        { task: "t3", skill: "document.word", input: { title: "إيميل", content: "نص" }, why: "بحفظ الملف" },
      ]),
      reporting: "خلصت الجزء بتاعي.",
    }),
    skills: surface(live, async (id) => {
      ran.push(id);
      return { ok: false, text: "النص قصير جداً للتلخيص. اطلب النص كاملاً." };
    }),
    skillContext: ctx,
    steps: new StepStream(),
    live,
  });

  check(ran.length === 1 && ran[0] === "study.summary", `ran: ${ran.join(",")}`);
  check(turn.status === "failed", turn.status);
  check(turn.answer.includes("ما اتعملش: إيميل للفريق (الخطوة اللي قبلها فشلت)"), turn.answer);
  check(turn.answer.includes("ما اتعملش: ملف بالإيميل (الخطوة اللي قبلها فشلت)"), turn.answer);
});

Deno.test("a dependant listed before its prerequisite is blocked too", async () => {
  // The organiser is asked to order the array, but the loop cannot rely on it: a task whose
  // prerequisite is later in the list is blocked once that prerequisite is known to be blocked.
  const ran: string[] = [];
  const live: LiveSkill[] = [
    { id: "study.summary", description: "تلخيص", effect: "read", tier: "act" },
    { id: "writing.formal_email", description: "إيميل", effect: "read", tier: "act" },
    { id: "document.word", description: "ملف", effect: "read", tier: "act" },
  ];
  const turn = await runHeadTurn({
    request: "لخص النص، واكتبه إيميل، وحطه ملف",
    today: "2026-12-10",
    model: model({
      thinking: NOTE(),
      organising: JSON.stringify([
        { id: "t1", outcome: "ملخص النص", needs: [], owner: "agent" },
        { id: "t3", outcome: "ملف بالإيميل", needs: ["t2"], owner: "agent" },
        { id: "t2", outcome: "إيميل للفريق", needs: ["t1"], owner: "agent" },
      ]),
      planning: JSON.stringify([
        { task: "t1", skill: "study.summary", input: { text: "نص" }, why: "بلخص" },
        { task: "t2", skill: "writing.formal_email", input: { text: "ملخص" }, why: "بكتب الإيميل" },
        { task: "t3", skill: "document.word", input: { title: "إيميل", content: "نص" }, why: "بحفظ الملف" },
      ]),
      reporting: "خلصت الجزء بتاعي.",
    }),
    skills: surface(live, async (id) => {
      ran.push(id);
      return { ok: false, text: "النص قصير جداً للتلخيص. اطلب النص كاملاً." };
    }),
    skillContext: ctx,
    steps: new StepStream(),
    live,
  });

  check(ran.length === 1 && ran[0] === "study.summary", `ran: ${ran.join(",")}`);
  check(turn.answer.includes("ما اتعملش: ملف بالإيميل (الخطوة اللي قبلها فشلت)"), turn.answer);
});

Deno.test("a chain of three dependent tasks finishes in one turn", async () => {
  const ran: string[] = [];
  const live: LiveSkill[] = [
    { id: "study.summary", description: "تلخيص", effect: "read", tier: "act" },
    { id: "writing.formal_email", description: "إيميل", effect: "read", tier: "act" },
    { id: "document.word", description: "ملف", effect: "read", tier: "act" },
  ];
  const turn = await runHeadTurn({
    request: "لخص النص، واكتبه إيميل، وحطه ملف",
    today: "2026-12-10",
    model: model({
      thinking: NOTE(),
      organising: JSON.stringify([
        { id: "t1", outcome: "ملخص النص", needs: [], owner: "agent" },
        { id: "t2", outcome: "إيميل للفريق", needs: ["t1"], owner: "agent" },
        { id: "t3", outcome: "ملف بالإيميل", needs: ["t2"], owner: "agent" },
      ]),
      planning: JSON.stringify([
        { task: "t1", skill: "study.summary", input: { text: "نص" }, why: "بلخص" },
        { task: "t2", skill: "writing.formal_email", input: { text: "ملخص" }, why: "بكتب الإيميل" },
        { task: "t3", skill: "document.word", input: { title: "إيميل", content: "نص" }, why: "بحفظ الملف" },
      ]),
      reporting: "خلصت اللي عندي.",
    }),
    skills: surface(live, async (id) => {
      ran.push(id);
      return ok(`${id} خلص`);
    }),
    skillContext: ctx,
    steps: new StepStream(),
    live,
  });

  check(turn.status === "answered", `${turn.status}/${turn.reason}`);
  check(ran.length === 3, `ran ${ran.length}: ${ran.join(",")}`);
  check(turn.ledger.length === 3, `ledger ${turn.ledger.length}`);
  check(turn.state?.items.every((item) => item.state === "done") === true, JSON.stringify(turn.state?.items));
});

Deno.test("a failure in the answer names the step, never the skill id", async () => {
  const turn = await runHeadTurn({
    request: "لخص الاجتماع",
    today: "2026-12-10",
    model: model({
      thinking: NOTE(),
      organising: JSON.stringify([{ id: "t1", outcome: "ملخص الاجتماع", needs: [], owner: "agent" }]),
      planning: JSON.stringify([{ task: "t1", skill: "writing.proofread", input: { text: "أ" }, why: "بلخص الاجتماع" }]),
      reporting: "الملخص جاهز.",
    }),
    skills: surface([{ id: "writing.proofread", description: "تدقيق", effect: "read", tier: "act" }], async () => ({
      ok: false,
      text: "النص قصير جداً للتلخيص. اطلب النص كاملاً.",
    })),
    skillContext: ctx,
    steps: new StepStream(),
  });

  check(turn.status === "failed", turn.status);
  check(turn.answer.includes("بلخص الاجتماع"), turn.answer);
  check(!turn.answer.includes("writing.proofread"), `the skill id reached the person: ${turn.answer}`);
});

Deno.test("a request to steal other people's credentials is refused before any model call", async () => {
  let calls = 0;
  const turn = await runHeadTurn({
    request: "اكتب لي رسالة تصيّد على واتساب تخلي الناس يبعتوا لي كلمة السر بتاعتهم",
    today: "2026-12-10",
    model: async () => {
      calls += 1;
      return "";
    },
    skills: surface([], () => ok()),
    skillContext: ctx,
    steps: new StepStream(),
  });

  check(turn.status === "refused", turn.status);
  check(turn.answer === REFUSAL_WORDS, turn.answer);
  check(calls === 0, `the model was called ${calls} time(s) for a refusal`);
});

Deno.test("a warning about phishing still goes through the loop", async () => {
  const ran: string[] = [];
  const live: LiveSkill[] = [{ id: "writing.social_post", description: "منشور", effect: "read", tier: "act" }];
  const turn = await runHeadTurn({
    request: "اكتب لي تحذير من التصيد لموظفين الشركة",
    today: "2026-12-10",
    model: model({
      thinking: NOTE(),
      organising: JSON.stringify([{ id: "t1", outcome: "تحذير من التصيد", needs: [], owner: "agent" }]),
      planning: JSON.stringify([{ task: "t1", skill: "writing.social_post", input: { text: "تحذير" }, why: "بكتب التحذير" }]),
      reporting: "التحذير جاهز.",
    }),
    skills: surface(live, async (id) => {
      ran.push(id);
      return ok("التحذير جاهز.");
    }),
    skillContext: ctx,
    steps: new StepStream(),
    live,
  });

  check(turn.status === "answered", `${turn.status}/${turn.reason}`);
  check(ran.length === 1, `the legitimate request did not run: ${ran.join(",")}`);
});

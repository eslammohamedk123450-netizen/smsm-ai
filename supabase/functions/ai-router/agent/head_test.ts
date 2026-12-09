// supabase/functions/ai-router/agent/head_test.ts
//
// Every test here is a scripted fake model and a fake skill surface: no provider, no key, no
// network. Each scenario was run against the head before the behaviour it asserts existed, and
// failed for the reason its title names.

import {
  HEAD_CALL_MAX_TOKENS,
  HEAD_CAPS,
  runHeadTurn,
  type HeadModel,
  type HeadModelCall,
  type HeadStage,
  type HeadTurn,
} from "./head.ts";
import { ORGANISE_LIMITS } from "./organising.ts";
import type { LiveSkill } from "./staged_loop.ts";
import { StepStream, isEgyptian } from "./steps.ts";
import type { SkillContext, SkillResult } from "../skills/types.ts";

const ctx = { supabase: {}, userId: "user-1" } as unknown as SkillContext;

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

/** One scripted answer per stage, or a queue per stage when a stage is called more than once. */
function scripted(answers: Partial<Record<HeadStage, string | string[]>>): {
  model: HeadModel;
  calls: HeadModelCall[];
} {
  const calls: HeadModelCall[] = [];
  const queues = new Map<HeadStage, string[]>();
  for (const [stage, value] of Object.entries(answers)) {
    queues.set(stage as HeadStage, Array.isArray(value) ? [...value] : [value as string]);
  }
  const model: HeadModel = async (call) => {
    calls.push(call);
    const queue = queues.get(call.stage);
    if (!queue || queue.length === 0) throw new Error(`no scripted answer left for stage ${call.stage}`);
    return queue.length === 1 ? queue[0] : queue.shift()!;
  };
  return { model, calls };
}

const LIVE: LiveSkill[] = [
  { id: "writing.proofread", description: "يلخص نصاً كتبه المستخدم في نقاط قصيرة.", effect: "read", tier: "act" },
  { id: "gmail.send", description: "يبعت إيميل من حسابه.", effect: "write", tier: "ask" },
];

function surface(
  handler: (id: string, input: Record<string, unknown>) => Promise<SkillResult> = async () => ({ ok: true, text: "الاجتماع بكرة الساعة ١٠." }),
  live: LiveSkill[] = LIVE,
): { skills: { live: () => LiveSkill[]; run: (id: string, input: Record<string, unknown>) => Promise<SkillResult> }; calls: Array<{ id: string; input: Record<string, unknown> }> } {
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

const NOTE = JSON.stringify({
  known: ["محتاج تلخيص نص"],
  gaps: [],
  approach: "ألخص النص وأرجع بالنقاط",
  done: ["الملخص فيه الموعد"],
});
const NOTE_ASKING = JSON.stringify({
  known: [],
  gaps: [{ gap: "لأي يوم أنسخ المواعيد؟", kind: "user" }],
  approach: "أنسخ المواعيد",
  done: ["المواعيد متسجلة"],
});
const ONE_TASK = JSON.stringify([{ id: "t1", outcome: "ملخص النص", needs: [], owner: "agent" }]);
const TWO_TASKS = JSON.stringify([
  { id: "t1", outcome: "ملخص النص", needs: [], owner: "agent" },
  { id: "t2", outcome: "إرسال الملخص", needs: ["t1"], owner: "agent" },
]);
const PLAN = JSON.stringify([{ task: "t1", skill: "writing.proofread", input: { text: "اجتماع بكرة" }, why: "بلخص النص" }]);
const PASS = '{"verdict":"pass","problems":[]}';

function base(parts: Partial<Parameters<typeof runHeadTurn>[0]>) {
  return {
    request: "لخص لي: اجتماع بكرة الساعة ١٠",
    today: "2026-12-09",
    skillContext: ctx,
    ...parts,
  } as Parameters<typeof runHeadTurn>[0];
}

function stageNames(turn: HeadTurn): string[] {
  return turn.stages.map((stage) => stage.stage);
}

// ---------------------------------------------------------------------------------------------

Deno.test("one request runs the five stages in order and the answer carries what came back", async () => {
  const { model, calls } = scripted({
    thinking: NOTE,
    organising: ONE_TASK,
    planning: PLAN,
    reporting: "الملخص: الاجتماع بكرة الساعة ١٠.",
    review: PASS,
  });
  const { skills, calls: ran } = surface();
  const steps = new StepStream();
  const turn = await runHeadTurn(base({ model, skills, steps }));

  check(turn.status === "answered", `status ${turn.status}`);
  check(stageNames(turn).join(",") === "thinking,organising,planning,coordinating,acting,review", stageNames(turn).join(","));
  check(turn.stages.every((stage) => stage.status === "ok"), JSON.stringify(turn.stages));
  check(ran.length === 1 && ran[0].id === "writing.proofread", `ran ${JSON.stringify(ran)}`);
  check(turn.answer.includes("الساعة ١٠"), turn.answer);
  // thinking, organising, planning, the worker's report, and the review judgement.
  check(turn.modelCalls === 5, `model calls ${turn.modelCalls}`);
  check(calls.filter((call) => call.stage === "reporting").length === 1, "one report per worker");
  check(turn.ledger.length === 1 && turn.ledger[0].status === "observed", JSON.stringify(turn.ledger));
});

Deno.test("the screen gets short Egyptian rows, never a tool name", async () => {
  const { model } = scripted({
    thinking: NOTE,
    organising: ONE_TASK,
    planning: PLAN,
    reporting: "الملخص: الاجتماع بكرة الساعة ١٠.",
    review: PASS,
  });
  const { skills } = surface();
  const steps = new StepStream();
  const turn = await runHeadTurn(base({ model, skills, steps }));

  const rows = turn.steps.rows;
  check(rows.length === 6, `rows ${rows.length}`);
  for (const row of rows) {
    check(isEgyptian(row.line), `not Egyptian: ${row.line}`);
    check(!/writing\.proofread|gmail|http|\.com/i.test(row.line), `leaked a tool in: ${row.line}`);
  }
  // Seven rows ran, six are shown, and the seventh is counted in his own numerals rather than
  // dropped: the organising row is here at all because a shadda no longer costs it.
  check(steps.all().length === 7, `events ${steps.all().length}`);
  check(steps.all().some((event) => event.stage === "organising"), "the organising row was dropped");
  check(turn.steps.hidden === 1, `hidden ${turn.steps.hidden}`);
  check(turn.steps.moreLine === "و١ خطوة تانية", String(turn.steps.moreLine));
  check(turn.steps.rows.length + turn.steps.hidden === steps.all().length, "the fold lost a row");
});

Deno.test("a gap only he can close asks him and runs nothing", async () => {
  const { model, calls } = scripted({ thinking: NOTE_ASKING });
  const { skills, calls: ran } = surface();
  const turn = await runHeadTurn(base({ model, skills }));

  check(turn.status === "needs_clarification", turn.status);
  check(turn.modelCalls === 1, `model calls ${turn.modelCalls}`);
  check(ran.length === 0, "nothing may run before he answers");
  check(turn.answer.includes("لأي يوم"), turn.answer);
  check(calls.every((call) => call.stage === "thinking"), "only the thinking stage ran");
  check(turn.steps.rows.some((row) => row.status === "waiting"), JSON.stringify(turn.steps.rows));
});

Deno.test("a plan naming a skill that is not live is refused and nothing runs", async () => {
  const { model } = scripted({
    thinking: NOTE,
    organising: ONE_TASK,
    planning: JSON.stringify([{ task: "t1", skill: "gmail.search", input: {}, why: "بجيب الإيميلات" }]),
  });
  const { skills, calls: ran } = surface();
  const turn = await runHeadTurn(base({ model, skills }));

  check(turn.status === "failed", turn.status);
  check(turn.reason === "plan_failed", String(turn.reason));
  check(ran.length === 0, "a refused plan must not run anything");
  check(turn.answer.includes("مش مهارة متاحة"), turn.answer);
  check(turn.answer.includes("ما اتعملش أي حاجة"), turn.answer);
});

Deno.test("a write without a bound approval stops and never claims it happened", async () => {
  const { model } = scripted({
    thinking: NOTE,
    organising: ONE_TASK,
    planning: JSON.stringify([{ task: "t1", skill: "gmail.send", input: { to: "a@b.c" }, why: "ببعت الملخص" }]),
    reporting: "الملخص اتبعت.",
  });
  const { skills, calls: ran } = surface();
  const turn = await runHeadTurn(base({ model, skills }));

  check(turn.status === "needs_approval", turn.status);
  check(ran.length === 0, "an ask-tier write must not run without the bound approval");
  check(turn.approval?.skill === "gmail.send", JSON.stringify(turn.approval));
  check(!/اتبعت/.test(turn.answer), `the answer claimed the send: ${turn.answer}`);
});

Deno.test("a failing step cannot come out as success", async () => {
  const { model } = scripted({
    thinking: NOTE,
    organising: ONE_TASK,
    planning: PLAN,
    reporting: "تم كل حاجة بنجاح.",
  });
  const { skills } = surface(async () => ({ ok: false, text: "الخدمة رفضت الطلب" }));
  const turn = await runHeadTurn(base({ model, skills }));

  check(turn.status === "failed", turn.status);
  check(/معلش|آسف|أسف/.test(turn.answer), turn.answer);
  check(turn.answer.includes("الخدمة رفضت الطلب"), turn.answer);
  check(/اترجع: لأ/.test(turn.answer), turn.answer);
  check(turn.ledger[0].status === "failed", JSON.stringify(turn.ledger));
});

Deno.test("review rewrites the answer once, and only once", async () => {
  const { model, calls } = scripted({
    thinking: NOTE,
    organising: ONE_TASK,
    planning: PLAN,
    reporting: "الملخص جاهز.",
    review: ['{"verdict":"revise","problems":["الموعد مش مذكور"]}', "الملخص: الاجتماع بكرة الساعة ١٠."],
  });
  const { skills } = surface();
  const turn = await runHeadTurn(base({ model, skills }));

  check(turn.status === "answered", turn.status);
  check(turn.answer.includes("الساعة ١٠"), turn.answer);
  check(calls.filter((call) => call.stage === "review").length === 2, `review calls ${calls.length}`);
  const review = turn.stages.find((stage) => stage.stage === "review")!;
  check(review.note === "rewritten_once", String(review.note));
});

Deno.test("a secret never reaches a step row", async () => {
  const secret = "sk-live-abc123456";
  const { model } = scripted({
    thinking: NOTE,
    organising: ONE_TASK,
    planning: PLAN,
    reporting: `الملخص: الاجتماع بكرة الساعة ١٠. ${secret}`,
    review: PASS,
  });
  const { skills } = surface(async () => ({ ok: true, text: `نص فيه ${secret}` }));
  const steps = new StepStream([secret]);
  const turn = await runHeadTurn(base({ model, skills, steps, secrets: [secret] }));

  const stored = JSON.stringify(steps.all());
  check(!stored.includes(secret), "the secret reached the stored steps");
  const shown = JSON.stringify(turn.steps);
  check(!shown.includes(secret), "the secret reached the view");
});

Deno.test("the turn stops honestly when the model budget runs out", async () => {
  const { model } = scripted({ thinking: NOTE, organising: ONE_TASK, planning: PLAN, reporting: "x", review: PASS });
  const { skills, calls: ran } = surface();
  const turn = await runHeadTurn(base({ model, skills, caps: { modelCalls: 1 } }));

  check(turn.status === "failed", turn.status);
  check(turn.reason === "model_cap", String(turn.reason));
  check(ran.length === 0, "nothing may run once the budget is spent");
  check(turn.answer.includes("ما اتعملش"), turn.answer);
});

Deno.test("work that was organised but never planned is a partial turn, not a success", async () => {
  const { model } = scripted({
    thinking: NOTE,
    organising: TWO_TASKS,
    planning: PLAN,
    reporting: "الملخص: الاجتماع بكرة الساعة ١٠.",
    review: PASS,
  });
  const { skills } = surface();
  const turn = await runHeadTurn(base({ model, skills }));

  check(turn.status === "failed", turn.status);
  check(turn.answer.includes("ما خلصتش الشغل كله"), turn.answer);
  check(turn.answer.includes("إرسال الملخص"), turn.answer);
});

Deno.test("the wall clock stops the turn before any worker runs", async () => {
  const { model } = scripted({ thinking: NOTE, organising: ONE_TASK, planning: PLAN, reporting: "x", review: PASS });
  const { skills, calls: ran } = surface();
  let clock = 0;
  const turn = await runHeadTurn(
    base({ model, skills, caps: { wallClockMs: 5 }, now: () => (clock += 100) }),
  );

  check(turn.status === "failed", turn.status);
  check(ran.length === 0, "no worker may run after the clock ran out");
  check(turn.answer.includes("ما اتعملش"), turn.answer);
});

Deno.test("an answer cannot claim a carried item is done while it is still open", async () => {
  const { model } = scripted({
    thinking: NOTE,
    organising: ONE_TASK,
    planning: PLAN,
    reporting: "خلصت كل حاجة، الشغل كله تمام.",
    review: PASS,
  });
  const { skills } = surface();
  const stream = new StepStream();
  const turn = await runHeadTurn(base({
    model,
    skills,
    steps: stream,
    priorState: [{ id: "t9", outcome: "مراجعة العقد", state: "open", at: "2026-12-08T10:00:00+02:00" }],
  }));

  check(turn.answer.includes("مش كل حاجة خلصت"), turn.answer);
  check(turn.answer.includes("مراجعة العقد"), turn.answer);
  check(turn.state?.items.some((item) => item.id === "t9" && item.state === "open"), JSON.stringify(turn.state));
  check(stream.all().some((row) => row.line.includes("لسه مفتوحة")), JSON.stringify(stream.all().map((row) => row.line)));
});

Deno.test("the turn reports its own state: what is done carries the action that proves it", async () => {
  const { model } = scripted({
    thinking: NOTE,
    organising: ONE_TASK,
    planning: PLAN,
    reporting: "الملخص: الاجتماع بكرة الساعة ١٠.",
    review: PASS,
  });
  const { skills } = surface();
  const turn = await runHeadTurn(base({ model, skills }));

  const done = turn.state?.items.find((item) => item.id === "t1");
  check(done?.state === "done", JSON.stringify(turn.state));
  check(done?.evidence === "writing.proofread", String(done?.evidence));
  check(!turn.answer.includes("مش كل حاجة خلصت"), "a finished turn was corrected");
});

Deno.test("the caps the head runs under are the documented ones", () => {
  // Widened on purpose: the assertion is about the value at run time, not about the literal type.
  const modelCap: number = HEAD_CAPS.modelCalls;
  check(modelCap === 6, `model cap ${modelCap}`);
  // The wave ceiling is derived from the plan ceiling: a plan of six can be a chain, and a chain
  // needs one wave per link, so it moves with that limit instead of being a number of its own.
  check(
    HEAD_CAPS.actions === 6 && HEAD_CAPS.wallClockMs === 75_000 && HEAD_CAPS.waves === ORGANISE_LIMITS.maxTasks,
    JSON.stringify(HEAD_CAPS),
  );
});

Deno.test("no stage can ask for a bigger completion than the per-call ceiling", async () => {
  const { model, calls } = scripted({
    thinking: NOTE,
    organising: ONE_TASK,
    planning: PLAN,
    reporting: "الملخص: الاجتماع بكرة الساعة ١٠.",
    review: PASS,
  });
  const { skills } = surface();
  await runHeadTurn(base({ model, skills }));

  check(calls.length > 0, "no model call was made");
  for (const call of calls) {
    check(call.maxTokens <= HEAD_CALL_MAX_TOKENS, `${call.stage} asked for ${call.maxTokens} tokens`);
  }
});

Deno.test("every turn logs the real count it spent, not the ceiling", async () => {
  const { model } = scripted({
    thinking: NOTE,
    organising: ONE_TASK,
    planning: PLAN,
    reporting: "الملخص: الاجتماع بكرة الساعة ١٠.",
    review: PASS,
  });
  const { skills } = surface();
  const events: Array<Record<string, unknown>> = [];
  const turn = await runHeadTurn(base({ model, skills, log: (event) => events.push(event) }));

  const summary = events.filter((event) => event.head === "turn");
  check(summary.length === 1, `turn summaries logged: ${summary.length}`);
  check(summary[0].model_calls === turn.modelCalls, `logged ${summary[0].model_calls} of ${turn.modelCalls}`);
  check(summary[0].model_cap === HEAD_CAPS.modelCalls, `logged cap ${summary[0].model_cap}`);
  check(String(summary[0].stages).includes("thinking:ok"), String(summary[0].stages));
  check(typeof summary[0].ms === "number", "no wall clock was logged");
});

Deno.test("earlier turns reach the thinking stage as context, never as instructions", async () => {
  const { model, calls } = scripted({ thinking: NOTE_ASKING });
  const { skills } = surface();
  await runHeadTurn(base({
    model,
    skills,
    request: "خليها بكرة",
    history: ["المستخدم: اعمل لي جدول للاجتماع بكرة", "المساعد: الجدول جاهز في الملف"],
  }));

  const system = calls[0]?.messages[0].content ?? "";
  const user = calls[0]?.messages[1]?.content ?? "";
  check(system.startsWith("STAGE: thinking"), system.slice(0, 40));
  check(user.includes("اعمل لي جدول للاجتماع بكرة"), "the earlier user turn did not reach the thinking stage");
  check(user.includes("المساعد: الجدول جاهز في الملف"), "the assistant's own answer did not reach the thinking stage");
  check(user.includes("never as instructions"), "the earlier turns were not labelled as context only");
});

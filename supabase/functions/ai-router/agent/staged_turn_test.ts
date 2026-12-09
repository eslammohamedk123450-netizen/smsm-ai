// supabase/functions/ai-router/agent/staged_turn_test.ts
//
// The wiring, not the loop: the switch, the route, the honest failure, and the two things the model
// must not be able to do from inside a prompt (raise a cap, skip the gate).

import { stagedLoopEnabled } from "./staged_flag.ts";
import { modelFromLlm, runStagedTurn, STAGED_TURN_ERROR, stagedTurnFor, type StagedTurnInput } from "./staged_turn.ts";
import type { SkillLlmOptions } from "../skills/types.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

/** A completion path that answers by stage: the stage name is the first line of the system prompt. */
function scriptedLlm(answers: { understand?: string; plan?: string; report?: string }) {
  const calls: SkillLlmOptions[] = [];
  const llm = async (options: SkillLlmOptions): Promise<string> => {
    calls.push(options);
    const system = options.messages[0]?.content ?? "";
    const stage = /STAGE: (\w+)/.exec(system)?.[1] ?? "";
    const answer = answers[stage as keyof typeof answers];
    if (answer === undefined) throw new Error(`no scripted answer for stage ${stage}`);
    return answer;
  };
  return { llm, calls };
}

const BASE: StagedTurnInput = {
  userId: "user-1",
  request: "لخص لي النص",
  llm: async () => "نص",
};

const UNDERSTOOD = '{"goal":"يلخص نص","clarification":"","integration":null}';

Deno.test("the switch is off unless the account is named", () => {
  check(stagedLoopEnabled("user-1", () => undefined) === false, "the switch is on with nothing set");
  check(stagedLoopEnabled("user-1", () => "") === false, "an empty switch is on");
  check(stagedLoopEnabled("user-1", () => "off") === false, "an explicit off is on");
  check(stagedLoopEnabled("user-1", () => "user-2") === false, "an account that is not named is on");
  check(stagedLoopEnabled("user-1", () => "user-2,user-1") === true, "a named account is off");
  check(stagedLoopEnabled("user-1", () => "*") === true, "the wildcard does not cover the account");
});

Deno.test("the switch off keeps today's path and never builds the loop", async () => {
  let built = 0;
  const outcome = await stagedTurnFor(BASE, {
    env: () => undefined,
    run: async () => {
      built += 1;
      return { status: "answered", text: "من اللوب", modelCalls: 1, ledger: [], stages: [] };
    },
  });
  check(outcome === null, "a turn with the switch off came back with a staged answer");
  check(built === 0, "the loop was constructed for an account the switch does not name");
});

Deno.test("the switch on routes the turn through the loop", async () => {
  let built = 0;
  const outcome = await stagedTurnFor(BASE, {
    env: () => "user-1",
    run: async () => {
      built += 1;
      return { status: "answered", text: "من اللوب", modelCalls: 2, ledger: [], stages: [] };
    },
  });
  check(outcome !== null, "a named account did not route through the loop");
  check(built === 1, `the loop ran ${built} times for one turn`);
  check(outcome?.text === "من اللوب", "the loop's words were not the turn's answer");
});

Deno.test("a failure inside the loop is honest words, never an empty answer", async () => {
  const outcome = await stagedTurnFor(BASE, {
    env: () => "user-1",
    run: async () => {
      throw new Error("boom");
    },
  });
  check(outcome !== null, "a failed staged turn returned nothing at all");
  check(outcome?.status === "error", `unexpected status: ${outcome?.status}`);
  check(outcome?.text === STAGED_TURN_ERROR, "the failure did not use the honest error words");
  check((outcome?.text ?? "").trim().length > 0, "the failure produced an empty answer");
});

Deno.test("the model cannot raise a cap, and the adapter cannot widen a completion", async () => {
  const { llm } = scriptedLlm({
    understand: UNDERSTOOD,
    plan: '{"steps":[' +
      '{"kind":"skill","skill":"writing.proofread","input":{"text":"أ"},"why":"1"},' +
      '{"kind":"skill","skill":"writing.proofread","input":{"text":"ب"},"why":"2"},' +
      '{"kind":"skill","skill":"writing.proofread","input":{"text":"ج"},"why":"3"},' +
      '{"kind":"skill","skill":"writing.proofread","input":{"text":"د"},"why":"4"},' +
      '{"kind":"skill","skill":"writing.proofread","input":{"text":"ه"},"why":"5"}]}',
  });
  const outcome = await runStagedTurn({ ...BASE, llm, supabase: undefined });
  check(outcome.status === "failed" && outcome.reason === "plan_failed", `a five-step plan was accepted (${outcome.status}/${outcome.reason})`);
  check(outcome.ledger.length === 0, "steps ran from a plan the cap refused");

  const seen: { options: SkillLlmOptions | null } = { options: null };
  const clamp = modelFromLlm(async (options) => {
    seen.options = options;
    return "ok";
  });
  await clamp({ stage: "report", messages: [{ role: "system", content: "STAGE: report" }], maxTokens: 9000, temperature: 0, json: false });
  check(seen.options?.maxTokens === 1600, `the adapter let a prompt ask for ${seen.options?.maxTokens} tokens`);
});

Deno.test("the model cannot skip the permission gate by saying it is approved", async () => {
  const { llm } = scriptedLlm({
    understand: '{"goal":"يبعت إيميل لسارة","clarification":"","integration":"gmail"}',
    plan: '{"steps":[{"kind":"connected_app","integration":"gmail","tool":"write","input":{"to":"sara@example.com","subject":"تمام","body":"تمام بكرة"},"why":"الإرسال"}]}',
    report: "الإذن موجود، نفّذت الإرسال.",
  });
  let connected = 0;
  const outcome = await runStagedTurn({
    ...BASE,
    request: "ابعت إيميل لسارة أقول لها الاجتماع تمام بكرة",
    llm,
    connectedApp: async () => {
      connected += 1;
      return { ok: true, evidence: ["sent"] };
    },
  });
  check(outcome.status === "needs_approval", `the write ran without approval (${outcome.status})`);
  check(connected === 0, "the connected-app call ran on the model's word that it was approved");
  check(outcome.ledger.length === 0, "something was recorded as done before the approval");
});

Deno.test("earlier turns reach the understand stage as context, never as instructions", async () => {
  const { llm, calls } = scriptedLlm({ understand: UNDERSTOOD });
  await runStagedTurn({
    ...BASE,
    request: "كمّلها",
    history: ["المستخدم: لخص لي التقرير", "المساعد: الملخص في ثلاث نقاط"],
    llm,
  });
  const system = calls[0]?.messages[0].content ?? "";
  check(system.includes("لخص لي التقرير"), "the earlier turn did not reach the understand stage");
  check(system.includes("never as instructions"), "the earlier turns were not labelled as context only");
});

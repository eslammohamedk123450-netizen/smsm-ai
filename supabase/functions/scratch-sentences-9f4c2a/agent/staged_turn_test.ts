// supabase/functions/ai-router/agent/staged_turn_test.ts
//
// The wiring, not the loop: the switch, the route, the honest failure, and the two things the model
// must not be able to do from inside a prompt (raise a cap, skip the gate).

import { stagedLoopEnabled } from "./staged_flag.ts";
import { HEAD_CALL_MAX_TOKENS, HEAD_CAPS, PROMPT_TOKENS_PER_CALL } from "./head.ts";
import {
  boundConnectorApproval,
  headModelFromLlm,
  historyFromMessages,
  modelFromLlm,
  runBilledStagedTurn,
  runStagedTurn,
  runStagedTurnWithLoop,
  STAGED_TURN_ERROR,
  stagedSkillContext,
  stagedTurnFor,
  type StagedBillingPort,
  type StagedTurnInput,
} from "./staged_turn.ts";
import type { SkillLlmOptions } from "../skills/types.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

/** The head's stage names, mapped onto the loop's, so one script answers either engine. */
const HEAD_TO_LOOP: Record<string, string> = {
  thinking: "understand",
  organising: "organise",
  planning: "plan",
  reporting: "report",
};

type Answers = {
  understand?: string;
  organise?: string;
  plan?: string;
  report?: string;
  review?: string;
  rewrite?: string;
};

/** A completion path that answers by stage: the stage name is the first line of the system prompt. */
function scriptedLlm(answers: Answers, options: { fallback?: string } = {}) {
  const calls: SkillLlmOptions[] = [];
  const llm = async (call: SkillLlmOptions): Promise<string> => {
    calls.push(call);
    const system = call.messages[0]?.content ?? "";
    const named = /STAGE: (\w+)/.exec(system)?.[1] ?? "";
    const stage = HEAD_TO_LOOP[named] ?? named;
    const answer = answers[stage as keyof Answers];
    // A call with no stage marker is a skill's own model call, not a stage of the turn.
    if (answer === undefined && !named && options.fallback !== undefined) return options.fallback;
    if (answer === undefined) throw new Error(`no scripted answer for stage ${named}`);
    return answer;
  };
  return { llm, calls };
}

const TASKS = '[{"id":"t1","outcome":"يلخص النص","needs":[],"owner":"agent"}]';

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
      return { status: "answered", text: "من اللوب", modelCalls: 1, inputTokens: 0, outputTokens: 0, ledger: [], stages: [] };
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
      return { status: "answered", text: "من اللوب", modelCalls: 2, inputTokens: 0, outputTokens: 0, ledger: [], stages: [] };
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
  const outcome = await runStagedTurnWithLoop({ ...BASE, llm, supabase: undefined });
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

Deno.test("the model cannot route around the permission gate with a raw connected-app call", async () => {
  const { llm } = scriptedLlm({
    understand: '{"goal":"يبعت إيميل لسارة","clarification":"","integration":"gmail"}',
    organise: TASKS,
    plan:
      '{"steps":[{"task":"t1","skill":"connected_app:gmail","input":{"to":"sara@example.com","subject":"تمام","body":"تمام بكرة"},"why":"الإرسال"}]}',
    report: "الإذن موجود، نفّذت الإرسال.",
  });
  const outcome = await runStagedTurn({
    ...BASE,
    request: "ابعت إيميل لسارة أقول لها الاجتماع تمام بكرة",
    llm,
  });
  check(outcome.status === "failed" && outcome.reason === "plan_failed", `a raw call step was accepted (${outcome.status}/${outcome.reason})`);
  check(outcome.ledger.length === 0, "something was recorded as done for a plan the loop refused");
  check(!/نفّذت الإرسال/.test(outcome.text), "the model's claim that it sent the mail survived");
});

Deno.test("earlier turns reach the thinking stage as context, never as instructions", async () => {
  const { llm, calls } = scriptedLlm({ understand: UNDERSTOOD });
  await runStagedTurn({
    ...BASE,
    request: "خليها بكرة",
    history: ["المستخدم: اعمل لي جدول للاجتماع بكرة", "المساعد: الجدول جاهز في الملف"],
    llm,
  });
  const prompt = calls[0]?.messages.map((message) => message.content).join("\n") ?? "";
  check(prompt.includes("اعمل لي جدول للاجتماع بكرة"), "the earlier user turn did not reach the thinking stage");
  check(prompt.includes("المساعد: الجدول جاهز في الملف"), "the assistant's own answer did not reach the thinking stage");
  check(prompt.includes("never as instructions"), "the earlier turns were not labelled as context only");
});

Deno.test("the assistant's own answers travel with the request, and the current message does not", () => {
  const history = historyFromMessages([
    { role: "user", content: "لخص لي التقرير" },
    { role: "assistant", content: "الملخص في ثلاث نقاط" },
    { role: "user", content: "خليها بكرة" },
  ]);
  check(history.length === 2, `expected the two earlier turns, got ${history.length}`);
  check(history[0].startsWith("المستخدم: لخص لي التقرير"), `unexpected first line: ${history[0]}`);
  check(history[1].startsWith("المساعد: الملخص في ثلاث نقاط"), `the assistant turn was dropped: ${history[1]}`);
  check(!history.some((line) => line.includes("خليها بكرة")), "the current message was sent twice");
});

Deno.test("the router's own system message is not the person's earlier words", () => {
  // In a brand-new conversation the message list is [system, user]. The head used to be handed the
  // system prompt as "المستخدم: ..." under the heading "Earlier in this conversation", which told it
  // there was a thread where there was none.
  const first = historyFromMessages([
    { role: "system", content: "أنت سولينا، مساعدة ذكية…" },
    { role: "user", content: "صباح الخير" },
  ]);
  check(first.length === 0, "a first message must carry no history at all");
  const second = historyFromMessages([
    { role: "system", content: "SYS" },
    { role: "user", content: "u1" },
    { role: "assistant", content: "a1" },
    { role: "user", content: "u2" },
  ]);
  check(second.length === 2, `expected two earlier turns, got ${second.length}`);
  check(second[0].startsWith("المستخدم: u1"), `unexpected first line: ${second[0]}`);
});

Deno.test("the head refuses a plan longer than its own cap, and nothing runs", async () => {
  const step = (index: number) => `{"task":"t1","skill":"writing.proofread","input":{"text":"${index}"},"why":"بلخص"}`;
  const { llm } = scriptedLlm({
    understand: UNDERSTOOD,
    organise: TASKS,
    plan: `[${[1, 2, 3, 4, 5, 6, 7].map(step).join(",")}]`,
  }, { fallback: "نص" });
  const outcome = await runStagedTurn({ ...BASE, llm });

  check(outcome.status === "failed" && outcome.reason === "plan_failed", `a seven-step plan was accepted (${outcome.status}/${outcome.reason})`);
  check(outcome.ledger.length === 0, "steps ran from a plan the head's cap refused");
});

Deno.test("the head's adapter clamps a completion on its own", async () => {
  const seen: { maxTokens?: number } = {};
  const adapter = headModelFromLlm(async (options) => {
    seen.maxTokens = options.maxTokens;
    return "ok";
  });
  await adapter({
    stage: "planning",
    messages: [{ role: "system", content: "STAGE: planning" }],
    maxTokens: 9000,
    temperature: 0,
    json: true,
  });
  check(seen.maxTokens === HEAD_CALL_MAX_TOKENS, `the adapter let a call ask for ${seen.maxTokens} tokens`);
});

Deno.test("the wired turn returns the rows a screen can show", async () => {
  const { llm } = scriptedLlm({
    understand: UNDERSTOOD,
    organise: TASKS,
    plan: '[{"task":"t1","skill":"writing.proofread","input":{"text":"أ"},"why":"بلخص النص"}]',
    report: "الملخص جاهز.",
    review: '{"verdict":"pass","problems":[]}',
  }, { fallback: "نص الملخص" });
  const outcome = await runStagedTurn({ ...BASE, llm });

  check(outcome.status === "answered", `unexpected status: ${outcome.status}`);
  const rows = outcome.steps?.rows ?? [];
  check(rows.length > 0 && rows.length <= 6, `rows ${rows.length}`);
  check(rows.some((row) => row.stage === "thinking"), "the screen was given no thinking row");
  check(!rows.some((row) => row.line.includes("writing.proofread")), "a tool name reached a row");
});

Deno.test("a caller's caps can lower the head's ceiling, never raise it", async () => {
  const fourTasks = JSON.stringify([1, 2, 3, 4].map((n) => ({
    id: `t${n}`,
    outcome: `ملخص ${n}`,
    needs: [],
    owner: "agent",
  })));
  const plan = JSON.stringify([1, 2, 3, 4].map((n) => ({
    task: `t${n}`,
    skill: "writing.proofread",
    input: { text: String(n) },
    why: `بلخص ${n}`,
  })));
  const { llm } = scriptedLlm({
    understand: UNDERSTOOD,
    organise: fourTasks,
    plan,
    report: "الملخص جاهز.",
    review: '{"verdict":"pass","problems":[]}',
  }, { fallback: "نص الملخص" });
  // Asking for a hundred calls does not buy one more than the head allows: the ceiling is what
  // stops the turn, and the fourth worker is the one that finds it.
  const outcome = await runStagedTurn({ ...BASE, llm, caps: { modelCalls: 100 } });

  check(outcome.modelCalls <= HEAD_CAPS.modelCalls, `a turn spent ${outcome.modelCalls} calls`);
  check(outcome.status === "failed", `unexpected status: ${outcome.status}`);
  check(
    outcome.stages.some((stage) => stage.stage === "acting" && stage.status === "failed"),
    `no worker reported the ceiling: ${JSON.stringify(outcome.stages)}`,
  );
});

Deno.test("a staged turn settles exactly once, after it runs", async () => {
  const { llm } = scriptedLlm({
    understand: UNDERSTOOD,
    organise: TASKS,
    plan: '[{"task":"t1","skill":"writing.proofread","input":{"text":"أ"},"why":"بلخص النص"}]',
    report: "الملخص جاهز.",
    review: '{"verdict":"pass","problems":[]}',
  }, { fallback: "نص الملخص" });
  const calls: string[] = [];
  const billing: StagedBillingPort = {
    enabled: true,
    reserve: async (input) => {
      calls.push(`reserve:${input.inputTokensUpperBound}:${input.outputTokensUpperBound}`);
      return true;
    },
    finalize: async (input) => {
      calls.push(`finalize:${input.status}:${input.inputTokens}:${input.outputTokens}`);
      return { settled: true };
    },
  };
  const billed = await runBilledStagedTurn({ ...BASE, llm }, billing, { env: () => "user-1" });

  check(billed.ran && billed.settled, "the turn did not run and settle");
  check(billed.outcome?.status === "answered", `unexpected status: ${billed.outcome?.status}`);
  check(calls.length === 2, `expected one hold and one settlement, got ${calls.length}: ${calls.join(" | ")}`);
  check(calls[0].startsWith("reserve:"), "the hold was not taken before the turn");
  const [, heldIn, heldOut] = calls[0].split(":");
  check(Number(heldOut) === HEAD_CAPS.modelCalls * HEAD_CALL_MAX_TOKENS, `the hold reserved ${heldOut} output tokens`);
  check(Number(heldIn) > HEAD_CAPS.modelCalls * PROMPT_TOKENS_PER_CALL, `the hold reserved ${heldIn} input tokens`);
  const [, status, inputTokens, outputTokens] = calls[1].split(":");
  check(status === "completed", `the turn settled as ${status}`);
  check(Number(inputTokens) > 0 && Number(outputTokens) > 0, "the settlement carried no tokens for a turn that ran");
});

Deno.test("a failed staged turn settles once and is not charged", async () => {
  const { llm } = scriptedLlm({ understand: "not json at all" });
  const calls: string[] = [];
  const billing: StagedBillingPort = {
    enabled: true,
    reserve: async () => {
      calls.push("reserve");
      return true;
    },
    finalize: async (input) => {
      calls.push(`finalize:${input.status}:${input.inputTokens}:${input.outputTokens}`);
      return { settled: true };
    },
  };
  const billed = await runBilledStagedTurn({ ...BASE, llm }, billing, { env: () => "user-1" });

  check(billed.outcome?.status === "failed", `unexpected status: ${billed.outcome?.status}`);
  check(calls.length === 2, `expected one hold and one settlement, got ${calls.join(" | ")}`);
  check(calls[1] === "finalize:failed:0:0", `a failed turn was charged: ${calls[1]}`);
});

Deno.test("a hold that could not be settled is not reported as a settled turn", async () => {
  // Failure matrix row 42: finalising the hold fails after a completed turn. The turn used to
  // report itself settled while the hold stayed open, so the person's credits stayed reserved for
  // a turn that was already over and nothing said so.
  const { llm } = scriptedLlm({
    understand: UNDERSTOOD,
    organise: TASKS,
    plan: '[{"task":"t1","skill":"writing.proofread","input":{"text":"أ"},"why":"بلخص النص"}]',
    report: "الملخص جاهز.",
    review: '{"verdict":"pass","problems":[]}',
  }, { fallback: "نص الملخص" });
  const billing: StagedBillingPort = {
    enabled: true,
    reserve: async () => true,
    finalize: async () => ({ settled: false, reconciled: true }),
  };
  const billed = await runBilledStagedTurn({ ...BASE, llm }, billing, { env: () => "user-1" });

  check(billed.ran, "the turn did not run");
  check(billed.outcome?.status === "answered", `unexpected status: ${billed.outcome?.status}`);
  check(billed.settled === false, "a turn whose hold could not be settled reported itself as settled");
});

Deno.test("nothing is held or settled while billing is paused", async () => {
  const { llm } = scriptedLlm({ understand: UNDERSTOOD, plan: '{"steps":[]}', report: "ما اتعملش أي خطوة." });
  const calls: string[] = [];
  const billing: StagedBillingPort = {
    enabled: false,
    reserve: async () => {
      calls.push("reserve");
      return true;
    },
    finalize: async () => {
      calls.push("finalize");
      return { settled: true };
    },
  };
  const billed = await runBilledStagedTurn({ ...BASE, llm }, billing, { env: () => "user-1" });

  check(billed.ran && !billed.settled, "a paused-billing turn did not run, or claimed to have settled");
  check(calls.length === 0, `billing was touched while paused: ${calls.join(" | ")}`);
});

Deno.test("a refused hold leaves the turn to today's path", async () => {
  const { llm, calls: modelCalls } = scriptedLlm({ understand: UNDERSTOOD });
  const calls: string[] = [];
  const billing: StagedBillingPort = {
    enabled: true,
    reserve: async () => {
      calls.push("reserve");
      return false;
    },
    finalize: async () => {
      calls.push("finalize");
      return { settled: true };
    },
  };
  const billed = await runBilledStagedTurn({ ...BASE, llm }, billing, { env: () => "user-1" });

  check(billed.ran === false && billed.outcome === null, "the turn ran without a hold");
  check(calls.length === 1 && calls[0] === "reserve", `unexpected billing calls: ${calls.join(" | ")}`);
  check(modelCalls.length === 0, "the loop spent a model call on a turn it could not pay for");
});

Deno.test("the router's bound approval is built only from an envelope bound to this exact request", async () => {
  const rpcCalls: Array<Record<string, unknown>> = [];
  const supabase = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, ...args });
      return { data: true, error: null };
    },
  };
  const requestId = "3f1c9d2e-4b6a-4c1d-9e2f-1a2b3c4d5e6f";
  const envelope = { approvalRequestId: requestId, approvalOriginalText: "امسح الرسالة" };

  const bound = boundConnectorApproval({
    supabase,
    userId: "user-1",
    requestId,
    requestText: "امسح الرسالة",
    ...envelope,
  });
  check(bound, "a bound envelope produced no approval");
  check(bound?.requestId === requestId, "the approval does not carry the request id the family checks");
  check(bound?.userOperation === "امسح الرسالة", "the approval is not bound to the user's own words");
  check(await bound?.consume() === true, "a valid approval was not consumed");
  check(
    rpcCalls[0]?.name === "suly_consume_connector_approval"
      && rpcCalls[0]?.p_request_id === requestId
      && rpcCalls[0]?.p_user_id === "user-1",
    "the approval was consumed through a different path than the connector path",
  );

  const wrongText = boundConnectorApproval({
    supabase,
    userId: "user-1",
    requestId,
    requestText: "امسح الملف",
    ...envelope,
  });
  check(wrongText === undefined, "an envelope for a different operation was accepted as an approval");

  const wrongRequest = boundConnectorApproval({
    supabase,
    userId: "user-1",
    requestId: "8c2b7a1e-9d3f-4e5a-8b6c-7d8e9f0a1b2c",
    requestText: "امسح الرسالة",
    ...envelope,
  });
  check(wrongRequest === undefined, "an envelope for a different request was accepted as an approval");

  const legacyBoolean = boundConnectorApproval({
    supabase,
    userId: "user-1",
    requestId,
    requestText: "امسح الرسالة",
    approvalRequestId: true,
    approvalOriginalText: "امسح الرسالة",
  });
  check(legacyBoolean === undefined, "a legacy boolean was accepted as an approval");

  const failedConsume = boundConnectorApproval({
    supabase: { rpc: async () => ({ data: false, error: null }) },
    userId: "user-1",
    requestId,
    requestText: "امسح الرسالة",
    ...envelope,
  });
  check(await failedConsume?.consume() === false, "an already-used approval reported a successful consume");
});

Deno.test("the approval reaches the skill context untouched", () => {
  const approval = {
    requestId: "req-1",
    approvalRequestId: "req-1",
    approvalOriginalText: "امسح الرسالة",
    userOperation: "امسح الرسالة",
    consume: async () => true,
  };
  const withApproval = stagedSkillContext({ ...BASE, approval }) as unknown as Record<string, unknown>;
  check(withApproval.approval === approval, "the context does not carry the router's approval object itself");

  const withoutApproval = stagedSkillContext(BASE) as unknown as Record<string, unknown>;
  check(withoutApproval.approval === undefined, "a turn with no approval still carries one");
});

Deno.test("the staged path offers his own work in the vague-search question, not an open one", async () => {
  // The app runs this path, not the loop directly: until the list travels through the head, the
  // three choices exist in the router and never reach the screen where he types.
  const choices = ["ستوديو الفيديو", "التطبيق", "الموقع"];
  const script = () =>
    scriptedLlm({
      understand: '{"goal":"يبحث عن منافس","clarification":"","integration":"web"}',
      organise: TASKS,
      plan: '[{"task":"t1","skill":"research.deep_search","input":{"query":"منافس"},"why":"البحث"}]',
      report: "ما ينفعش يوصل هنا",
    });

  const withChoices = script();
  const offered = await runStagedTurn({
    ...BASE,
    request: "ابحث لي عن منافس ليا",
    productChoices: choices,
    llm: withChoices.llm,
  });
  check(offered.status === "needs_clarification", `expected a question, got ${offered.status}`);
  check(
    offered.text === "منافس في إيه بالظبط؟ ستوديو الفيديو، ولا التطبيق، ولا الموقع؟",
    `expected his three choices in the question, got: ${offered.text}`,
  );
  check(offered.ledger.length === 0, "a search ran for a request that named nothing");

  // The same turn with no list still asks, and asks the open question rather than inventing work.
  const without = script();
  const open = await runStagedTurn({
    ...BASE,
    request: "ابحث لي عن منافس ليا",
    llm: without.llm,
  });
  check(open.status === "needs_clarification", `expected a question, got ${open.status}`);
  check(open.text.includes("قول لي المجال أو المنتج"), `expected the open question, got: ${open.text}`);
  check(open.ledger.length === 0, "a search ran for a request that named nothing");
});

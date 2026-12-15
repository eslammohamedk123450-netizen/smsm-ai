import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { parseAgentDecision, parseAgentProseAnswer, runAgentLoop, type AgentTool } from "./orchestrator.ts";
import { agentReplyFor } from "./agent_reply.ts";

/**
 * The shapes a planner reply can take that the loop refuses. Each one ends the same way today: the
 * loop fails, the reason is `invalid_decision`, and the step carries the planner's own detail. This
 * test is the reproduction for the turn that died on his question at 02:47 - whatever the model
 * wrote, the person must still get an answer.
 */
const REJECTED_SHAPES: Array<{ label: string; reply: string }> = [
  // A JSON object with the right keys but no answer text.
  { label: "json without answer", reply: '{"action":"respond"}' },
  // A valid tool name with no input used to sit here. It is not a refusal any more, on purpose: on
  // 14 Dec the live planner answered «شوف الكالندر بتاعي بكرة» with exactly that shape, the parser
  // threw the whole decision away, and the person was told her calendar was not connected. A bare
  // tool decision is the right tool with the arguments left out, so the loop runs the skill and the
  // skill's own argument check says what is missing. The refusals below are still refusals.
  // An answer longer than the loop's 6000 character ceiling.
  { label: "answer over the ceiling", reply: "الأخبار النهاردة: " + "تفاصيل ".repeat(900) },
  // A reply that opens with a bracket: refused as prose by construction.
  { label: "list opening with a bracket", reply: "[1] الذكاء الاصطناعي [2] الرقائق [3] السيارات الكهربائية" },
];

const TOOLS: AgentTool[] = [];

/** The loop's plan step, reduced to what it does with a reply: parse it, or refuse it. */
function plannerFor(reply: string, step: number) {
  return () => {
    const decision = parseAgentDecision(reply) ?? (step > 0 ? parseAgentProseAnswer(reply) : null);
    if (decision) return Promise.resolve(decision);
    return Promise.reject(new Error(`No eligible model returned a valid Agent decision. attempts=2 last=invalid_agent_decision: ${reply.slice(0, 400)}`));
  };
}

for (const shape of REJECTED_SHAPES) {
  Deno.test(`a planner reply refused as ${shape.label} ends in a plain answer, not a dead end`, async () => {
    const result = await runAgentLoop({
      messages: [{ role: "user", content: "ايه آخر حاجة حصلت في أخبار التقنية النهاردة؟" }],
      tools: TOOLS,
      maxSteps: 5,
      plan: plannerFor(shape.reply, 0),
      execute: () => Promise.resolve(null),
    });

    assertEquals(result.status, "failed", JSON.stringify(result));
    const reason = (result as { reason?: string }).reason ?? null;
    assertEquals(reason, "invalid_decision");
    // The refusal reason is kept for the log, and it is the only place it may live.
    const failure = result.steps.find((step) => step.status === "failed")?.error ?? "";
    assertEquals(failure.includes("invalid_agent_decision"), true, failure);

    // What the person reads: the direct answer when one was produced, the plain dead end otherwise.
    const withFallback = agentReplyFor({
      status: result.status,
      reason,
      fallbackAnswer: "مش قادر أتأكد من آخر الأخبار دلوقتي لأني ماقدرتش أدور. جرب تسألني تاني بعد شوية.",
    });
    assertEquals(withFallback.includes("مش قادر أتأكد من آخر الأخبار"), true, withFallback);

    const withoutFallback = agentReplyFor({ status: result.status, reason });
    assertEquals(withoutFallback.includes("تخطيط"), false, withoutFallback);
    assertEquals(withoutFallback.includes("السبب التشغيلي"), false, withoutFallback);
  });
}

Deno.test("a reply that is clean prose at step 0 is still refused, and the fallback answers it", async () => {
  const prose = "آخر أخبار التقنية النهاردة حوالين نماذج الذكاء الاصطناعي والرقائق.";
  const result = await runAgentLoop({
    messages: [{ role: "user", content: "ايه آخر حاجة حصلت في أخبار التقنية النهاردة؟" }],
    tools: TOOLS,
    maxSteps: 5,
    plan: plannerFor(prose, 0),
    execute: () => Promise.resolve(null),
  });
  assertEquals(result.status, "failed");
  // The same reply is accepted once a tool has run, which is why the dead end only bites at step 0.
  assertEquals(parseAgentProseAnswer(prose)?.action, "respond");
});

Deno.test("a decision written after a line of commentary, or fenced, is still a decision", () => {
  // The shape a model drifts into most often: it says a word first, then writes the object.
  const withCommentary = 'Here is the decision:\n```json\n{"action":"respond","answer":"تمام"}\n```\nأتمنى يكون ده اللي طلبته.';
  const decision = parseAgentDecision(withCommentary);
  assertEquals(decision?.action, "respond");
  assertEquals((decision as { answer?: string } | null)?.answer, "تمام");

  const fenced = '```json\n{"action":"tool","tool":"web.search","input":{"query":"أخبار التقنية"}}\n```';
  assertEquals(parseAgentDecision(fenced)?.action, "tool");

  const plain = '{"action":"clarify","question":"أنهي أخبار تقصد؟"}';
  assertEquals(parseAgentDecision(plain)?.action, "clarify");
});

Deno.test("loosening the parse does not turn a wrong or unrelated reply into a decision", () => {
  // A brace in prose with no decision inside stays refused.
  assertEquals(parseAgentDecision('مش عارف {ده مثال} أجيب لك إيه'), null);
  // A valid-looking object with an action the loop never accepts stays refused.
  assertEquals(parseAgentDecision('{"action":"delete_everything"}'), null);
  // A respond decision with no answer text stays refused.
  assertEquals(parseAgentDecision('{"action":"respond"}'), null);
  // An object nested inside a string is not harvested as the decision.
  assertEquals(parseAgentDecision('{"note":"{\\"action\\":\\"respond\\"}"}'), null);
});

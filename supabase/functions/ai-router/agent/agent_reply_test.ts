import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { agentReplyFor, PLAIN_DEAD_END } from "./agent_reply.ts";

/** Words that belong in a log, never on a screen. The sentence he read was made of these. */
const MACHINERY = ["تخطيط", "قرار", "السبب التشغيلي", "النماذج المتاحة", "الوكيل", "خطوة", "محاولتين"];

function assertPlain(text: string, label: string) {
  assertEquals(text.trim().length > 0, true, `${label}: empty`);
  for (const word of MACHINERY) {
    assertEquals(text.includes(word), false, `${label}: "${text}" still carries "${word}"`);
  }
  // One sentence, or a couple of short ones: never a wall of text.
  assertEquals(text.length <= 220, true, `${label}: ${text.length} characters is not one line`);
}

Deno.test("a planner failure never reaches the person as the answer", () => {
  const text = agentReplyFor({ status: "failed", reason: "invalid_decision" });
  assertPlain(text, "dead end");
  assertEquals(text, PLAIN_DEAD_END);
});

Deno.test("the direct answer is what the person reads when the planner could not decide", () => {
  const fallback = "مش قادر أتأكد من آخر الأخبار دلوقتي لأني ماقدرتش أدور. عمومًا آخر اللي أعرفه إن السوق بيتحرك حوالين الذكاء الاصطناعي.";
  const text = agentReplyFor({ status: "failed", reason: "invalid_decision", fallbackAnswer: fallback });
  assertEquals(text, fallback);
  assertPlain(text, "fallback");
});

Deno.test("every ending that can reach a person is plain Egyptian with no internal words", () => {
  const endings = [
    agentReplyFor({ status: "completed", answer: "الملخص جاهز في ثلاث نقط." }),
    agentReplyFor({ status: "needs_clarification", question: "أنهي ملف تقصد بالظبط؟" }),
    agentReplyFor({ status: "needs_confirmation" }),
    agentReplyFor({ status: "cancelled" }),
    agentReplyFor({ status: "failed", connectorReadCompleted: true, connectorToolkit: "Gmail" }),
    agentReplyFor({ status: "failed", connectorWriteCompleted: true, connectorToolkit: "Gmail" }),
    agentReplyFor({ status: "failed", reason: "unknown_tool" }),
    agentReplyFor({ status: "failed", reason: "planner_timeout" }),
  ];
  for (const [index, text] of endings.entries()) assertPlain(text, `ending ${index + 1}`);
});

Deno.test("an empty completed answer is a plain dead end, not an empty message", () => {
  assertEquals(agentReplyFor({ status: "completed", answer: "   " }), PLAIN_DEAD_END);
  assertEquals(agentReplyFor({ status: "needs_clarification", question: "" }).length > 0, true);
});

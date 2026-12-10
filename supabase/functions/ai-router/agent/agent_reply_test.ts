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

// Rows 28 and 29 of the failure matrix: a connector call that worked and a summary that did not.
// The existing ending test proves these are plain Egyptian with no internal words, which is not the
// same as pinning what he reads. A rewrite of either branch could have changed the promise ("I read
// it but could not summarise it" is very different from "I could not read it") with every test green.
Deno.test("row 28: a read that worked and a summary that failed says exactly that, and names the toolkit", () => {
  assertEquals(
    agentReplyFor({ status: "failed", connectorReadCompleted: true, connectorToolkit: "Gmail" }),
    "قدرت أقرأ من Gmail، بس ماقدرتش أطلع لك خلاصة موثوقة من اللي رجع. ماقولتش أي حاجة من عندي.",
  );
  // With no toolkit named it still says a read happened, and names nothing it cannot name.
  assertEquals(
    agentReplyFor({ status: "failed", connectorReadCompleted: true }),
    "قدرت أقرأ من التطبيق المتصل، بس ماقدرتش أطلع لك خلاصة موثوقة من اللي رجع. ماقولتش أي حاجة من عندي.",
  );
});

Deno.test("row 29: a write the connector confirmed and a reply that failed says exactly that", () => {
  assertEquals(
    agentReplyFor({ status: "failed", connectorWriteCompleted: true, connectorToolkit: "Gmail" }),
    "Gmail أكد إن العملية اتنفذت، بس ماقدرتش أكتب لك رد موثوق بعدها.",
  );
  assertEquals(
    agentReplyFor({ status: "failed", connectorWriteCompleted: true }),
    "التطبيق المتصل أكد إن العملية اتنفذت، بس ماقدرتش أكتب لك رد موثوق بعدها.",
  );
});

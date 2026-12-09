import { assert, assertEquals } from "jsr:@std/assert@1";
import { NO_TOOL_WORDS, needsToolWork, shouldRefuseNoToolCompletion } from "./tool_need.ts";

// Each case names what the person actually typed, because the gate's job is to
// read intent from words, not to be generous. A false "needs tools" spends a
// tool-loop call; a false "direct" is recoverable by saying "اعمل".
const ASKS_FOR_WORK: Array<[string, string]> = [
  ["a vault question", "إيه اللي في خزنتي؟"],
  ["opening the vault", "افتح لي خزنة الأسرار"],
  ["adding a key", "عايز أضيف مفتاح GitHub"],
  ["a Word file", "اعمل لي ملف Word عن فوائد المشي"],
  ["a document without a verb", "محتاج مستند PDF عن الخطة"],
  ["an explicit action", "جهّز لي جدول مذاكرة"],
  ["an English build request", "create a report about walking"],
  ["a vault question in English", "what is in my vault?"],
  ["a link with a verb", "لخص لي https://example.com/article"],
  ["a link on its own", "https://example.com/article"],
];

const STAYS_DIRECT: Array<[string, string]> = [
  ["a greeting", "ازيك يا صاحبي"],
  ["a plain explanation", "اشرح الفرق بين TCP وUDP"],
  ["an opinion question", "إيه رأيك في القهوة الصبح؟"],
  ["a vague wish", "ممكن تعمل حاجة حلوة؟"],
  ["an empty message", "   "],
  ["a question with no link and no verb", "إيه أحسن وقت للمشي؟"],
];

Deno.test("tool_need: work requests reach the tool loop", () => {
  for (const [label, message] of ASKS_FOR_WORK) {
    assert(needsToolWork(message), `${label} should need the tool loop: ${message}`);
  }
});

Deno.test("tool_need: questions that need no tool stay direct", () => {
  for (const [label, message] of STAYS_DIRECT) {
    assertEquals(needsToolWork(message), false, `${label} should stay direct: ${message}`);
  }
});

Deno.test("tool_need: a no-tool completion is refused when the request needed a tool", () => {
  assert(
    shouldRefuseNoToolCompletion({ status: "completed", toolStepsCompleted: 0, toolWorkRequired: true }),
    "a completed turn with no tool step must be refused",
  );
  assertEquals(
    shouldRefuseNoToolCompletion({ status: "completed", toolStepsCompleted: 1, toolWorkRequired: true }),
    false,
    "a turn that ran a tool may report completion",
  );
  assertEquals(
    shouldRefuseNoToolCompletion({ status: "completed", toolStepsCompleted: 0, toolWorkRequired: false }),
    false,
    "a question that needed no tool is allowed to answer directly",
  );
  assertEquals(
    shouldRefuseNoToolCompletion({ status: "failed", toolStepsCompleted: 0, toolWorkRequired: true }),
    false,
    "a failed turn already reports failure",
  );
  assert(NO_TOOL_WORDS.includes("مش هأقول"), "the refusal must not claim the work was done");
});

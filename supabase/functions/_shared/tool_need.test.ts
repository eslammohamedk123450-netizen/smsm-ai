import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  FAMILY_TERMS,
  NO_TOOL_WORDS,
  NOT_REACHED_FROM_CHAT,
  needsToolWork,
  shouldRefuseNoToolCompletion,
} from "./tool_need.ts";
import { skillCatalog } from "../ai-router/skills/registry.ts";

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
  // His own words, from the Telegram chat on 13 Dec and from how he asks for things. Each one
  // used to reach plain chat, which has no tools at all, so the honest-sounding answer was that
  // the feature does not exist while the skill sat in the registry.
  ["a voice note", "ابعتيلي صوت"],
  ["an image", "اعملي صورة عن البحر"],
  ["a reminder", "فكرني بكرة الصبح الساعة تسعة"],
  ["his day", "عندي إيه بكرة؟"],
  ["his mail", "شوف الجيميل عندي"],
  ["his drive", "حمّل الملف من الدرايف"],
  ["a search", "ابحثلي عن سعر تذكرة القطار"],
  ["an invoice", "لخص الفاتورة دي"],
  ["a translation", "ترجم الكلام ده للمصري"],
  ["his computer", "الجهاز شغال؟"],
  ["his commits", "مين عمل كوميت امبارح؟"],
  ["a goal", "حط لي هدف الشهر ده"],
  ["his calendar", "ضيف ميعاد عندي يوم الخميس"],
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
  // A company desk's part is written work: the answer is what the reviewer reads, so it is never
  // replaced with the refusal sentence just because no tool ran.
  assertEquals(
    shouldRefuseNoToolCompletion({ status: "completed", toolStepsCompleted: 0, toolWorkRequired: true, writtenDeliverable: true }),
    false,
    "a desk whose deliverable is the written answer must not be refused for running no tool",
  );
  assertEquals(
    shouldRefuseNoToolCompletion({ status: "completed", toolStepsCompleted: 0, toolWorkRequired: true, writtenDeliverable: false }),
    true,
    "a chat turn that promised work still needs its tool",
  );
  assert(
    NO_TOOL_WORDS.includes("مش هقول إني عملته"),
    "the refusal must not claim the work was done",
  );
  for (const word of ["أداة", "الأدوات", "tool"]) {
    assert(
      !NO_TOOL_WORDS.includes(word),
      `the refusal must not name our machinery: ${word}`,
    );
  }
});

Deno.test("tool_need: every family of skills has a way in, or a written reason why not", () => {
  const families = [
    ...new Set(skillCatalog().map((row) => String(row.family))),
  ].sort();
  for (const family of families) {
    const reached = Object.hasOwn(FAMILY_TERMS, family);
    const excused = Object.hasOwn(NOT_REACHED_FROM_CHAT, family);
    assert(
      reached || excused,
      `the "${family}" family has no words a person can use to reach it: add it to FAMILY_TERMS, or to NOT_REACHED_FROM_CHAT with the reason`,
    );
  }
  for (const family of Object.keys(FAMILY_TERMS)) {
    assert(
      families.includes(family),
      `FAMILY_TERMS names "${family}", which is not a family in the registry any more`,
    );
  }
});

Deno.test("the no-tool sentence does not tell him to repeat himself", async () => {
  const { NO_TOOL_WORDS } = await import("./tool_need.ts");
  // 13 Dec 01:03: the cause was our classification, and the sentence asked him to send it again.
  if (NO_TOOL_WORDS.includes("ابعت تاني")) throw new Error(`the sentence still asks him to repeat: ${NO_TOOL_WORDS}`);
  if (!NO_TOOL_WORDS.includes("مش فاهم طلبك")) throw new Error(`the sentence does not say we did not understand: ${NO_TOOL_WORDS}`);
});

Deno.test("his voice note's spelling of «المستودع» reaches GitHub", () => {
  // 13 Dec 01:20, as transcribed: «طيب ايه المستوضع اللي تقدر توصل اليه دلوقتي». Nothing matched, the
  // turn stayed in plain chat, and she told him to switch agent mode on in the app.
  const said = "طيب ايه المستوضع اللي تقدر توصل اليه دلوقتي اللي عليك صلحي عليك";
  if (!needsToolWork(said)) throw new Error("his own sentence must need a tool");
});

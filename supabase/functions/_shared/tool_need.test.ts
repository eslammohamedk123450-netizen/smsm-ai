import { assert, assertEquals } from "jsr:@std/assert@1";
import { needsToolWork } from "./tool_need.ts";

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
];

const STAYS_DIRECT: Array<[string, string]> = [
  ["a greeting", "ازيك يا صاحبي"],
  ["a plain explanation", "اشرح الفرق بين TCP وUDP"],
  ["an opinion question", "إيه رأيك في القهوة الصبح؟"],
  ["a vague wish", "ممكن تعمل حاجة حلوة؟"],
  ["an empty message", "   "],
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

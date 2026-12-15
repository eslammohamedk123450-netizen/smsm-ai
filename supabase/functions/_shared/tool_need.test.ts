import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  FAMILY_TERMS,
  NOT_REACHED_FROM_CHAT,
  liveFactProseNeedsACall,
  needsToolWork,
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


Deno.test("his voice note's spelling of «المستودع» reaches GitHub", () => {
  // 13 Dec 01:20, as transcribed: «طيب ايه المستوضع اللي تقدر توصل اليه دلوقتي». Nothing matched, the
  // turn stayed in plain chat, and she told him to switch agent mode on in the app.
  const said = "طيب ايه المستوضع اللي تقدر توصل اليه دلوقتي اللي عليك صلحي عليك";
  if (!needsToolWork(said)) throw new Error("his own sentence must need a tool");
});

Deno.test("tool_need: nothing here turns a prose answer into a sentence of ours", async () => {
  // The fence for the deletion above. A model that answered without running a tool has its answer
  // shown; the guards on the reply withhold a false claim, and this module has no business replacing
  // an answer with a fixed line. If someone adds one back, this fails.
  const module = await import("./tool_need.ts");
  assert(!("NO_TOOL_WORDS" in module), "the refusal sentence is back");
  assert(!("shouldRefuseNoToolCompletion" in module), "the no-tool refusal is back");
});

Deno.test("a live-fact question answered in prose at the first step is asked again", () => {
  // 15 Dec, the complaint in his words: «الدولار بكام انهارده» came back in prose with no tool call,
  // and the price a model writes from training data is the number this path exists to prevent.
  for (const question of ["الدولار بكام انهارده", "مواعيد القطارات بكرة", "أخبار النهاردة إيه"]) {
    if (!liveFactProseNeedsACall({ question, step: 0, correctionsIssued: 0 })) {
      throw new Error(`a live fact answered in prose must be asked again: ${question}`);
    }
  }
});

Deno.test("a greeting is not a live fact and its prose stands", () => {
  for (const question of ["مساء الخير", "عامل إيه النهاردة", "اسمك إيه"]) {
    if (liveFactProseNeedsACall({ question, step: 0, correctionsIssued: 0 })) {
      throw new Error(`a plain sentence must not be re-asked: ${question}`);
    }
  }
});

Deno.test("after a step, and after three corrections, the prose stands", () => {
  const question = "الدولار بكام انهارده";
  if (liveFactProseNeedsACall({ question, step: 1, correctionsIssued: 0 })) {
    throw new Error("after a tool step the answer is built on evidence and must stand");
  }
  if (liveFactProseNeedsACall({ question, step: 0, correctionsIssued: 3 })) {
    throw new Error("the correction budget is the loop's own; it must not loop");
  }
});

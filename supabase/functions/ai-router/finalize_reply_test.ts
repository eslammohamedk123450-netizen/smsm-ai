/**
 * The exit guards, driven with real sentences.
 *
 * The router cannot be started in a test - it is Deno.serve talking to Supabase and to vendors - so
 * the repo's other tests assert on index.ts as text. That proves a call site exists, and the first
 * person to move the call site keeps a green suite and loses the guard.
 *
 * These tests do not read index.ts. They call finalizeReply with a reply a model could have written
 * and with the words he actually sent, and they check what a person would read. The property being
 * measured is "the guards run on a reply that came from a door other than Telegram", which is what
 * the change is for.
 */
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { createSentenceGate, finalizeReply, type ReplyGuard } from "./reply_finalize.ts";

/** What he wrote, in the words he used. */
const HIS_WORDS = "اصل المشروع واقف عند حتة معينة";

Deno.test("an unasked self-introduction is removed on a door that is not Telegram", () => {
  const said = finalizeReply("أنا سولينا، مساعدتك. المشروع واقف عند خطوة الاختبار.", {
    hisMessage: HIS_WORDS,
    door: "site",
  });
  assertEquals(said, "المشروع واقف عند خطوة الاختبار.");
});

Deno.test("an invented attribution is removed and the answer around it stays", () => {
  const said = finalizeReply("زي ما قلت إن المشروع خلص. المشروع واقف عند خطوة الاختبار.", {
    hisMessage: HIS_WORDS,
    door: "site",
  });
  assertEquals(said.includes("زي ما قلت"), false, `a claim about him survived: ${said}`);
  assert(said.includes("المشروع واقف عند خطوة الاختبار"), `the answer around it stays: ${said}`);
});

Deno.test("an attribution his own words carry is kept", () => {
  const his = "قلتلك المشروع واقف عند خطوة الاختبار";
  const said = finalizeReply("زي ما قلت، المشروع واقف عند خطوة الاختبار.", {
    hisMessage: his,
    hisWords: his,
    door: "site",
  });
  assert(said.includes("زي ما قلت"), `a true attribution was removed: ${said}`);
});

Deno.test("a greeting still gets a greeting through the same exit", () => {
  const his = "مسا الفل ي حبي";
  const said = finalizeReply("مسا الفل، إيه اللي تحب نشتغل عليه النهاردة؟", {
    hisMessage: his,
    door: "telegram",
  });
  assertEquals(/نشتغل على/.test(said), false, `a brief came back: ${said}`);
  assert(said.includes("حبي"), `the endearment is answered: ${said}`);
});

Deno.test("an ordinary answer is returned exactly as the model wrote it", () => {
  const text = "المشروع واقف عند خطوة الاختبار، والخطوة اللي بعدها النشر.";
  assertEquals(finalizeReply(text, { hisMessage: HIS_WORDS, door: "telegram" }), text);
});

Deno.test("the door does not change the answer", () => {
  // The same person is on the other end whichever door she answers on. If a guard ever starts
  // behaving differently by door, this fails and the difference has to be argued for.
  const text = "أنا سولينا، مساعدتك. المشروع واقف عند خطوة الاختبار.";
  const site = finalizeReply(text, { hisMessage: HIS_WORDS, door: "site" });
  const telegram = finalizeReply(text, { hisMessage: HIS_WORDS, door: "telegram" });
  const app = finalizeReply(text, { hisMessage: HIS_WORDS, door: "app" });
  assertEquals(site, telegram);
  assertEquals(app, telegram);
});

Deno.test("a second pass changes nothing", () => {
  // The Telegram handler runs its own copy of these guards before the reply reaches the router, so on
  // that door the router's pass is the second one. A guard that is not idempotent would eat a second
  // sentence there and only there, which is exactly the kind of difference nobody would notice.
  const texts = [
    "أنا سولينا، مساعدتك. المشروع واقف عند خطوة الاختبار.",
    "زي ما قلت إن المشروع خلص. المشروع واقف عند خطوة الاختبار.",
    "مسا الفل، إيه اللي تحب نشتغل عليه النهاردة؟",
    "المشروع واقف عند خطوة الاختبار، والخطوة اللي بعدها النشر.",
  ];
  for (const text of texts) {
    const once = finalizeReply(text, { hisMessage: HIS_WORDS });
    assertEquals(finalizeReply(once, { hisMessage: HIS_WORDS }), once, `not idempotent: ${text}`);
  }
});

Deno.test("the router's exit is this function, and the guards are not also written out there", async () => {
  // The behaviour above is measured on the function; this one line is the wiring, and it is the same
  // shape the repo's other nine router tests use. It reads index.ts as text on purpose: the router
  // cannot be started in a test. What it can catch is the two ways this rots - the call site moved, or
  // a guard copied back into index.ts next to it.
  const router = await Deno.readTextFile(new URL("./index.ts", import.meta.url));
  assert(router.includes("finalizeReply(message.content,"), "the exit no longer calls finalizeReply");
  for (const guard of ["stripUnsolicitedIdentity(", "stripUnsupportedAttribution(", "keepGreetingWarm("]) {
    assertEquals(router.includes(guard), false, `${guard} is written out in index.ts as well as in the guard`);
  }
});

// ── the sentence gate: what a streamed answer is allowed to paint ─────────────

Deno.test("the gate holds the opening until the first sentence is decidable", () => {
  // His own exchange: the greeting he sent, and the reply that opens warm and then asks about work.
  const gate = createSentenceGate({ hisMessage: "مساء الفل يا حبي", door: "app" });
  assertEquals(gate.push("مساء الفل يا حبي، ").emitText, "", "half a sentence must not be painted");
  // A greeting turn is held whole now, so the warm line arrives when the stream closes.
  assertEquals(gate.push("نشتغل على إيه النهاردة؟").emitText, "", "a greeting turn is decided as a whole answer");
  const released = gate.finish().emitText;
  // The whole reply is a greeting answered with a brief, so the warm line replaces it - and it is the
  // first thing the screen sees, not the brief.
  assertEquals(/نشتغل|نبدأ/.test(released), false, `a brief was painted: ${released}`);
  assert(released.includes("حبي") || released.includes("مسا"), `the greeting is answered: ${released}`);
});

Deno.test("an ordinary streamed answer is released in sentences, and nothing is lost", () => {
  const text = "المشروع واقف عند خطوة الاختبار. والخطوة اللي بعدها النشر. وبعدها نراجع الأرقام.";
  const gate = createSentenceGate({ hisMessage: HIS_WORDS, door: "app" });
  let painted = "";
  for (const chunk of [text.slice(0, 12), text.slice(12, 40), text.slice(40)]) painted += gate.push(chunk).emitText;
  painted += gate.finish().emitText;
  assertEquals(painted, text, `the stream lost or reordered words: ${painted}`);
});

Deno.test("the last sentence is released when the stream ends", () => {
  const gate = createSentenceGate({ hisMessage: HIS_WORDS, door: "app" });
  assertEquals(gate.push("تمام، خلصنا").emitText, "", "an unfinished sentence waits");
  assertEquals(gate.finish().emitText, "تمام، خلصنا", "the tail is released at the end");
});

Deno.test("a sentence that never ends is still released, finalised", () => {
  const gate = createSentenceGate({ hisMessage: HIS_WORDS, door: "app" }, { maxHold: 80 });
  const long = "كلمة ".repeat(60);
  const released = gate.push(long).emitText;
  assert(released.length > 0, "the cap must not hold a sentence forever");
  assert(released.includes("كلمة"), `the held text was released whole: ${released}`);
});

Deno.test("the token stream paints through the gate, and closes it before the turn ends", async () => {
  // The behaviour is measured on the gate above. This is the wiring, in the shape the repo's other
  // router tests use, because the router cannot be started in a test. The token stream at the agent
  // path is the surface the app reads directly, so a call site that moves is a guard that stops
  // running without a single test going red.
  const router = await Deno.readTextFile(new URL("./index.ts", import.meta.url));
  assert(router.includes("createSentenceGate({ hisMessage: latestUserMessage })"), "the stream does not build the gate");
  assert(router.includes("publish(gated.emitText)"), "the refusal gate's output no longer passes through the warmth gate");
  assert(router.includes("publish(tailGate.emitText)"), "the tail flush bypasses the warmth gate");
  assert(router.includes("closeStream();"), "the stream does not release what the gate holds before it closes");
});

// ── one answer, whether it is streamed or sent whole ─────────────────────────

/** What the stream paints, for a model text fed in pieces. */
function streamed(text: string, hisMessage: string, chunks?: string[]): string {
  const gate = createSentenceGate({ hisMessage, door: "app" });
  let painted = "";
  for (const chunk of chunks ?? [text]) painted += gate.push(chunk).emitText;
  painted += gate.finish().emitText;
  return painted;
}

Deno.test("a greeting turn streams exactly what the JSON door sends", () => {
  // The failure this test exists for: the gate finalised the second sentence on its own, the greeting
  // guard saw a fresh greeting in it, and the person read two greetings back to back - «مسا النور يا
  // حبي. مسا النور 🌙 وإنت كمان يا حبي» - while Telegram, which sends one JSON answer, read one.
  for (const his of ["مساء الفل يا حبي", "ازيك يا حبي"]) {
    for (const model of [
      "مسا النور يا حبي. تحب نشتغل على إيه النهاردة؟",
      "أهلاً يا حبي. أنا سولينا مساعدتك. تحب نبدأ بإيه؟",
      "مسا النور يا حبي. مسا النور يا حبيبي. تحب نبدأ على ايه النهاردة؟",
    ]) {
      const whole = finalizeReply(model, { hisMessage: his, door: "telegram" });
      assertEquals(streamed(model, his), whole, `«${his}» / «${model}» streamed differently`);
      // Deliberately not asserted here: that the answer carries one greeting. Whether the guard fires
      // at all is the guard's coverage, not the paths' agreement - «تحب نبدأ» is not in its list, so
      // both doors currently send that double greeting together. This test is about the two doors
      // agreeing, and it would hide the coverage gap if it asserted the count too.
    }
  }
});

Deno.test("a guard fires once per turn, not once per sentence", () => {
  // Two sentences that both ask about work, after a greeting: the guard may answer once. The second
  // sentence is not a second greeting.
  const said = finalizeReply("تمام. نشتغل على إيه؟ ومحتاج إيه تاني؟", { hisMessage: "ازيك يا حبي" });
  assertEquals((said.match(/إزيك|الحمد لله|كويسة/g) ?? []).length <= 1, true, `the guard fired twice: ${said}`);
});

Deno.test("a non-greeting turn still streams sentence by sentence, and nothing is lost", () => {
  const text = "المشروع واقف عند خطوة الاختبار. والخطوة اللي بعدها النشر. وبعدها نراجع الأرقام.";
  const chunks = [text.slice(0, 9), text.slice(9, 30), text.slice(30)];
  assertEquals(streamed(text, HIS_WORDS, chunks), finalizeReply(text, { hisMessage: HIS_WORDS }), "the stream and the JSON answer differ");
});

Deno.test("a guard that fired once does not fire again in the same turn", () => {
  // The set is what the sentence gate shares across sentences. Driven here directly, because the gate's
  // greeting turns are held whole and would hide a set that stopped working.
  const applied = new Set<ReplyGuard>();
  const ctx = { hisMessage: "ازيك يا حبي", appliedGuards: applied };
  const first = finalizeReply("تمام. نشتغل على إيه؟", ctx);
  assertEquals(applied.has("greeting"), true, "the greeting guard did not fire on the first sentence");
  const second = finalizeReply("ومحتاج إيه تاني؟", ctx);
  assertEquals(second, "ومحتاج إيه تاني؟", `the greeting guard fired a second time: ${second}`);
});

// The refusal claim. Measured 19 Dec, two turns: the planner answered «البحث اترفض في اللفة دي» with
// `refused: []`, no door call and no tool result anywhere in the conversation. A claim about the
// system that the turn's own facts do not carry is replaced by what is true; a refusal that did
// happen keeps its sentence; and a caller that cannot say what happened changes nothing.
Deno.test("a refusal the turn did not carry is replaced, and the rest of the reply stays", () => {
  const said = finalizeReply("مقدرتش أجيب السعر دلوقتي – البحث اترفض في اللفة دي، ومش هقولك رقم من عندي.", {
    hisMessage: "بكام آيفون 17 برو ٢٥٦ جيجا في مصر دلوقتي؟",
    refusal: { refused: [], toolErrors: 0 },
  });
  assertEquals(said.includes("اترفض"), false, `a false refusal survived: ${said}`);
  assertEquals(said.includes("اللفة"), false, `the reply talks about the turn: ${said}`);
  assert(said.includes("مش هقولك رقم من عندي"), `the honest half stays: ${said}`);
  assert(said.includes("مقدرتش أجيب السعر دلوقتي"), `the honest half stays: ${said}`);
  assertEquals(said, "مقدرتش أجيب السعر دلوقتي، ومش هقولك رقم من عندي.");
});

Deno.test("a refusal the turn really carried keeps its sentence", () => {
  const withRefusedFamily = finalizeReply("البحث اترفض في اللفة دي.", {
    hisMessage: "بكام آيفون؟",
    refusal: { refused: ["search"], toolErrors: 0 },
  });
  assertEquals(withRefusedFamily, "البحث اترفض في اللفة دي.");
  const withToolError = finalizeReply("البحث اترفض في اللفة دي.", {
    hisMessage: "بكام آيفون؟",
    refusal: { refused: [], toolErrors: 1 },
  });
  assertEquals(withToolError, "البحث اترفض في اللفة دي.");
});

Deno.test("a reply that was nothing but the false claim reads the exit's own failure sentence", () => {
  const said = finalizeReply("البحث اترفض في اللفة دي.", {
    hisMessage: "بكام آيفون؟",
    refusal: { refused: [], toolErrors: 0 },
  });
  assertEquals(said, "مقدرتش أعمل الطلب ده دلوقتي، جرّب تاني بعد شوية.");
  assertEquals(said.includes("اللفة"), false, `the reply talks about the turn: ${said}`);
  assertEquals(said.includes("اترفض"), false, `a false refusal survived: ${said}`);
});

Deno.test("unknown facts are not a denial: with no facts the reply is left alone", () => {
  const text = "البحث اترفض في اللفة دي.";
  assertEquals(finalizeReply(text, { hisMessage: "بكام آيفون؟" }), text);
  assertEquals(finalizeReply(text, { hisMessage: "بكام آيفون؟", refusal: null }), text);
});

Deno.test("a sentence about a person refusing something is not a claim about the system", () => {
  // «رفض» in a sentence about his manager is not the guard's business, and the guard reads the subject
  // for exactly this reason.
  const text = "المدير رفض الطلب بتاعه وخلاص.";
  assertEquals(finalizeReply(text, { hisMessage: "إيه أخبار الطلب؟", refusal: { refused: [], toolErrors: 0 } }), text);
});

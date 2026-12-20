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
import { stripUnsupportedRefusalClaim } from "../_shared/refusal_claim_guard.ts";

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
// `refused: []`, no door call and no tool result anywhere in the conversation. The guard is narrow: it
// fires only when the sentence places the refusal in THIS turn and this turn's own facts say nothing
// was refused. The four cases below that stay untouched are the reviewer's, verbatim: a reply may talk
// about a refusal, and a statement about another day, a policy or a plan may be exactly right.
const NO_REFUSAL = { refused: [], toolErrors: 0, toolCompleted: 0 };

Deno.test("a this-turn refusal nothing carried takes the whole reply to the failure sentence", () => {
  // The claim sits inside a sentence that also says something else, so the sentence is not cut open:
  // the first version of this guard removed the clause and left a reply the person had to read around,
  // and on the reviewer's fourth case it left a sentence beginning with «ف».
  const said = finalizeReply("البحث اترفض في اللفة دي، فمقدرتش أجيب السعر.", {
    hisMessage: "بكام آيفون 17 برو النهاردة؟",
    refusal: NO_REFUSAL,
  });
  assertEquals(said, "مقدرتش أعمل الطلب ده دلوقتي، جرّب تاني بعد شوية.");
  assertEquals(said.includes("فمقدرتش"), false, `a fragment survived: ${said}`);
});

Deno.test("a this-turn refusal that was the whole sentence is removed and the rest of the reply stays", () => {
  const said = finalizeReply("مقدرتش أجيب السعر دلوقتي. البحث اترفض في اللفة دي. مش هقولك رقم من عندي.", {
    hisMessage: "بكام آيفون 17 برو النهاردة؟",
    refusal: NO_REFUSAL,
  });
  assertEquals(said, "مقدرتش أجيب السعر دلوقتي. مش هقولك رقم من عندي.");
  assertEquals(said.includes("اترفض"), false, `a false refusal survived: ${said}`);
  assertEquals(said.includes("اللفة"), false, `the reply talks about the turn: ${said}`);
});

Deno.test("a refusal about another day stays: it may be true, and it is not this turn's claim", () => {
  const text = "البحث اترفض امبارح عشان الخدمة كانت واقفة.";
  assertEquals(finalizeReply(text, { hisMessage: "إيه حكاية البحث؟", refusal: NO_REFUSAL }), text);
});

Deno.test("a refusal that is a policy stays: the policy exists whether or not this turn refused", () => {
  const text = "الطلب ده مرفوض من سياسة الاستخدام، ومش هقدر أكمله.";
  assertEquals(finalizeReply(text, { hisMessage: "ليه الطلب واقف؟", refusal: NO_REFUSAL }), text);
});

Deno.test("a refusal about a plan stays: the plan is not this turn", () => {
  const text = "بحثك في الخطة المجانية اترفض.";
  assertEquals(finalizeReply(text, { hisMessage: "ليه البحث مش شغال؟", refusal: NO_REFUSAL }), text);
});

Deno.test("a refusal the turn really carried keeps its sentence", () => {
  const withRefusedFamily = finalizeReply("البحث اترفض في اللفة دي.", {
    hisMessage: "بكام آيفون؟",
    refusal: { refused: ["search"], toolErrors: 0, toolCompleted: 0 },
  });
  assertEquals(withRefusedFamily, "البحث اترفض في اللفة دي.");
  const withToolError = finalizeReply("البحث اترفض في اللفة دي.", {
    hisMessage: "بكام آيفون؟",
    refusal: { refused: [], toolErrors: 1, toolCompleted: 0 },
  });
  assertEquals(withToolError, "البحث اترفض في اللفة دي.");
});

Deno.test("unknown facts are not a denial: with no facts the reply is left alone", () => {
  const text = "البحث اترفض في اللفة دي.";
  assertEquals(finalizeReply(text, { hisMessage: "بكام آيفون؟" }), text);
  assertEquals(finalizeReply(text, { hisMessage: "بكام آيفون؟", refusal: null }), text);
});

Deno.test("a sentence about a person refusing something is not a claim about the system", () => {
  const text = "المدير رفض الطلب بتاعه وخلاص.";
  assertEquals(finalizeReply(text, { hisMessage: "إيه أخبار الطلب؟", refusal: NO_REFUSAL }), text);
});

Deno.test("no sentence the guard lets through begins with «و» or «ف», and none names the turn", () => {
  const replies = [
    "مقدرتش أجيب السعر دلوقتي. البحث اترفض في اللفة دي. مش هقولك رقم من عندي.",
    "البحث اترفض في اللفة دي، فمقدرتش أجيب السعر.",
    "البحث اترفض في اللفة دي.",
  ];
  for (const reply of replies) {
    const said = finalizeReply(reply, { hisMessage: "بكام آيفون؟", refusal: NO_REFUSAL });
    for (const sentence of said.split(/(?<=[.!؟?])\s+/u)) {
      const clean = sentence.trim();
      if (!clean) continue;
      assertEquals(/^[وف]\S/u.test(clean), false, `a sentence begins with a conjunction: ${said}`);
      assertEquals(clean.includes("اللفة"), false, `a sentence names the turn: ${said}`);
      assertEquals(clean.includes("اترفض"), false, `a sentence carries the claim: ${said}`);
    }
  }
});

// Rules 5 and 6 from the reviewer, both before the guard ever served.
Deno.test("text inside quotes is somebody else's words and the guard leaves the sentence alone", () => {
  // Driven on the guard itself: the exit's attribution guard also reads a sentence that opens with
  // «إنت قلت لي», and a test through the whole chain would measure that guard instead of this one.
  const quoted = "إنت قلت لي «البحث اترفض في اللفة دي»، وده مش صح.";
  assertEquals(stripUnsupportedRefusalClaim(quoted, NO_REFUSAL), quoted);
  const written = "كتبت «البحث اترفض في اللفة دي» في الملاحظات.";
  assertEquals(stripUnsupportedRefusalClaim(written, NO_REFUSAL), written);
});

Deno.test("the noun and «ممنوع» are claims too, when the sentence places them in this turn", () => {
  const noun = finalizeReply("الرفض جه من المزوّد في اللفة دي، فمش هقولك رقم.", {
    hisMessage: "بكام آيفون النهاردة؟",
    refusal: NO_REFUSAL,
  });
  assertEquals(noun, "مقدرتش أعمل الطلب ده دلوقتي، جرّب تاني بعد شوية.");
  const forbidden = finalizeReply("البحث ممنوع في اللفة دي.", {
    hisMessage: "بكام آيفون النهاردة؟",
    refusal: NO_REFUSAL,
  });
  assertEquals(forbidden, "مقدرتش أعمل الطلب ده دلوقتي، جرّب تاني بعد شوية.");
});

Deno.test("a question about a refusal stays a question, and a provider key that is refused is not this turn", () => {
  const question = "تحب أعيد البحث اللي اترفض؟";
  assertEquals(finalizeReply(question, { hisMessage: "مفيش نتايج", refusal: NO_REFUSAL }), question);
  const key = "المفتاح مرفوض عند المزوّد.";
  assertEquals(finalizeReply(key, { hisMessage: "إيه المشكلة؟", refusal: NO_REFUSAL }), key);
});

Deno.test("no guard may leave the person with nothing", () => {
  // Measured 20 Dec on v603 and v605 alike: the person quoted the model's own words back to correct
  // them, the attribution guard removed the only sentence, and the answer was silence. Silence reads
  // worse than a wrong sentence, and it punishes the person who caught the mistake.
  const said = finalizeReply("إنت قلت لي «البحث اترفض في اللفة دي»، وده مش صح.", {
    hisMessage: "قلت إيه عن البحث؟",
    hisWords: "قلت إيه عن البحث؟",
  });
  assertEquals(said, "مقدرتش أعمل الطلب ده دلوقتي، جرّب تاني بعد شوية.");
  assertEquals(said.trim().length > 0, true, "the exit served an empty reply");
  // The refusal guard's own empty case lands in the same sentence, through the same backstop.
  assertEquals(
    finalizeReply("البحث اترفض في اللفة دي.", { hisMessage: "بكام آيفون؟", refusal: NO_REFUSAL }),
    "مقدرتش أعمل الطلب ده دلوقتي، جرّب تاني بعد شوية.",
  );
});

Deno.test("a stream that painted nothing serves the failure sentence once, not per sentence", () => {
  // The parity suite caught the first version of the backstop: it fired on a sentence the guards had
  // removed mid-answer, so a streamed reply carried the failure sentence where the JSON door carried
  // the answer. The backstop belongs to the whole answer.
  const his = "المشروع وصل فين؟";
  const model = "زي ما قلت إن المشروع خلص. المشروع واقف عند خطوة الاختبار.";
  const gate = createSentenceGate({ hisMessage: his });
  let out = "";
  for (let i = 0; i < model.length; i += 5) out += gate.push(model.slice(i, i + 5)).emitText;
  out += gate.finish().emitText;
  assertEquals(out, finalizeReply(model, { hisMessage: his }), "the stream and the JSON answer differ");
  assertEquals(out.includes("مقدرتش أعمل الطلب"), false, `the failure sentence leaked into a working answer: ${out}`);

  // And a stream where every sentence is removed says the one sentence, once.
  const allRemoved = createSentenceGate({ hisMessage: "قلت إيه عن البحث؟", hisWords: "قلت إيه عن البحث؟" });
  let none = "";
  const text = "إنت قلت لي «البحث اترفض في اللفة دي»، وده مش صح.";
  for (let i = 0; i < text.length; i += 4) none += allRemoved.push(text.slice(i, i + 4)).emitText;
  none += allRemoved.finish().emitText;
  assertEquals(none, "مقدرتش أعمل الطلب ده دلوقتي، جرّب تاني بعد شوية.");
});

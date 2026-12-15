import {
  VOICE_TRANSCRIPT_MARKER,
  VOICE_TURN_MARKER,
  isVoiceTurn,
  voiceTurnInstruction,
} from "./voice_mode_prompt.ts";
import { distillTurnMemory } from "./account_memory.ts";
import { stripVoiceMarker } from "./voice_marker.ts";
import {
  assert,
  assertEquals,
  assertIncludes,
  assertNotIncludes,
} from "../telegram-webhook/test_support.ts";

const MARKER_LINE = "[رسالة صوتية من صاحب الحساب، مفرّغة إلى نص]";

// ---------------------------------------------------------------------------
// Which turns are spoken
// ---------------------------------------------------------------------------

Deno.test("a recording is a spoken turn, with or without the flag", () => {
  assertEquals(
    isVoiceTurn({ bodyFlag: undefined, message: `${MARKER_LINE}\nعايز أفضفض شوية` }),
    true,
  );
  assertEquals(
    isVoiceTurn({ bodyFlag: true, message: "كتبت رسالة عادية" }),
    true,
    "the mode is on: a typed turn is still spoken",
  );
  assertEquals(
    isVoiceTurn({ bodyFlag: false, message: "كتبت رسالة عادية" }),
    false,
  );
  assertEquals(
    isVoiceTurn({ bodyFlag: undefined, message: "كتبت رسالة عادية" }),
    false,
    "a client that sends neither keeps the old behaviour",
  );
  // The flag is a boolean, not a truthy string: a client cannot switch the mode by accident.
  assertEquals(isVoiceTurn({ bodyFlag: "true", message: "عادي" }), false);
});

// ---------------------------------------------------------------------------
// What the model is told
// ---------------------------------------------------------------------------

Deno.test("the spoken-turn block carries its own marker and is not a persona", () => {
  const block = voiceTurnInstruction();
  assertIncludes(block, VOICE_TURN_MARKER);
  assertIncludes(block, "صوت");
  // The two rules the owner set: listen first, and act only after he says yes.
  assertIncludes(block, "ما تحوّليش كل كلامه لطلب");
  assertIncludes(block, "اسأليه قبل ما تنفذي");
  // It never names a model or a provider, and it never says where the words came from.
  for (
    const forbidden of [
      "openai",
      "gemini",
      "groq",
      "speechify",
      "llm",
      "model",
      "provider",
      "transcri",
    ]
  ) {
    assertNotIncludes(block.toLowerCase(), forbidden);
  }
});

Deno.test("the spoken-turn block is the same every time, so a cache cannot drift", () => {
  assertEquals(voiceTurnInstruction(), voiceTurnInstruction());
});

// ---------------------------------------------------------------------------
// What the account remembers
// ---------------------------------------------------------------------------

Deno.test("a spoken fact is remembered as his words, not as our marker", () => {
  const said = "أنا بحب القهوة السادة وبشربها كل صباح";
  const marked = `${MARKER_LINE}\n${said}`;

  // What the router stores is the stripped text; this is the assertion that keeps the strip in
  // place, because the marker in a memory row is our plumbing read back to him as his own words.
  const distilled = distillTurnMemory({ request: stripVoiceMarker(marked), answer: "" });
  assert(distilled !== null, "a fact about him is worth remembering");
  assertEquals(distilled!.content, said);
  assertNotIncludes(distilled!.content, "رسالة صوتية");

  // The strip lives in the writer now, not only in the caller. On 15 Dec a row was stored from a
  // voice note with the marker in front of it, so a caller that forgets is a defect that reaches
  // him; this is the assertion that it cannot, whatever the caller passes.
  const unstripped = distillTurnMemory({ request: marked, answer: "" });
  assert(unstripped !== null, "the turn is still remembered");
  assertNotIncludes(
    unstripped!.content,
    "رسالة صوتية",
    "our plumbing reached a memory row",
  );
  assertIncludes(unstripped!.content, "القهوة السادة");
});

Deno.test("a spoken «افتكر» is kept the way he said it", () => {
  const said = "افتكر إن النهاردة ليلة اختبار الجودة";
  const distilled = distillTurnMemory({
    request: stripVoiceMarker(`${MARKER_LINE}\n${said}`),
    answer: "",
  });
  assert(distilled !== null, "an explicit request to remember is kept");
  assertIncludes(distilled!.content, "ليلة اختبار الجودة");
  assertNotIncludes(distilled!.content, "رسالة صوتية");
});

Deno.test("a vent said out loud is kept as a note, and the same words typed are not", () => {
  const vent = "أنا زهقان من الشغل النهاردة ومش قادر أركز";

  // Typed, it names a day and teaches nothing durable: the rule that keeps «عايز أعرف ميعاد
  // القطار بكرة» out of memory still holds.
  assertEquals(distillTurnMemory({ request: vent, answer: "" }), null);

  // Said out loud, the day is when he said it. It is kept, and it is kept below an identity fact.
  const spoken = distillTurnMemory({ request: vent, answer: "", spoken: true });
  assert(spoken !== null, "what he says about his day is remembered");
  assertEquals(spoken!.kind, "note");
  assertEquals(spoken!.content, vent);
  assertEquals(spoken!.importance, 3);

  // A durable fact said out loud is still a fact at full importance.
  const fact = distillTurnMemory({ request: "أنا ساكن في طنطا", answer: "", spoken: true });
  assertEquals(fact!.kind, "fact");
  assertEquals(fact!.importance, 4);
});

Deno.test("a question is never remembered, spoken or typed", () => {
  assertEquals(
    distillTurnMemory({ request: "هو ميعاد القطر بكرة كام؟", answer: "", spoken: true }),
    null,
  );
});

// ---------------------------------------------------------------------------
// A recording that did not come through
// ---------------------------------------------------------------------------

Deno.test("a recording is told its transcript may be wrong; a typed message is not", () => {
  const typed = voiceTurnInstruction();
  const heard = voiceTurnInstruction({ transcript: true });
  assertIncludes(heard, VOICE_TRANSCRIPT_MARKER);
  assertIncludes(heard, "مش واضح");
  assertNotIncludes(typed, "مش واضح", "a typed message is exact and is never called unclear");
  assertNotIncludes(typed, VOICE_TRANSCRIPT_MARKER);
});

Deno.test("the rule is judgement, not a length: a short clear note is still answered", () => {
  const heard = voiceTurnInstruction({ transcript: true });
  assertIncludes(heard, "«تمام»", "the short clear case is named, so the rule cannot become a threshold");
  assertIncludes(heard, "ما تخمّنيش");
  assertIncludes(heard, "يقوله تاني أو يكتبه");
  const rule = heard.split(VOICE_TRANSCRIPT_MARKER)[1] ?? "";
  assertEquals(/[0-9]/.test(rule), false, "a character count came back into the transcript rule");
});

Deno.test("she does not describe the machinery when she did not hear it", () => {
  // The markers are ours and are stripped from what he sees; the words she is given are what matters.
  const heard = voiceTurnInstruction({ transcript: true })
    .split(VOICE_TRANSCRIPT_MARKER).join("")
    .split(VOICE_TURN_MARKER).join("")
    .toLowerCase();
  for (
    const forbidden of [
      "transcri",
      "openai",
      "gemini",
      "groq",
      "whisper",
      "deepgram",
      "assemblyai",
      "provider",
      "model",
    ]
  ) {
    assertNotIncludes(heard, forbidden);
  }
  assertIncludes(heard, "ما تشرحيش", "the rule that keeps the machinery out of her answer");
});

Deno.test("the transcript block is the same every time, so a cache cannot drift", () => {
  assertEquals(
    voiceTurnInstruction({ transcript: true }),
    voiceTurnInstruction({ transcript: true }),
  );
});

Deno.test("an unclear recording is told not to guess, and gets no transcript rules to apply", () => {
  const block = voiceTurnInstruction({ transcript: true, unclear: true });
  assertIncludes(block, VOICE_TRANSCRIPT_MARKER);
  assertIncludes(block, "ما تخمّنيش");
  assertIncludes(block, "مش واضح");
  assertNotIncludes(block, "لو اللي وصل مش مفهوم", "the judging rule is replaced, not stacked");
  assertNotIncludes(block, "التسجيل ولا عن أي حاجة تقنية");
});

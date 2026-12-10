import { assertEquals, assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  createRefusalGate,
  egyptianRefusal,
  guardRefusalTurn,
  isAffectionateRequest,
  isModelRefusal,
  isSensitiveRequest,
  warmFallback,
} from "./refusal.ts";

/** The exact sentence the app printed at 03:25. It must never be the last word again. */
const INCIDENT = "I'm sorry, but I can't help with that.";
const LATIN = /[A-Za-z]/;
const ARABIC = /[\u0600-\u06FF]/;

Deno.test("the exact incident: an affectionate turn refused is answered warmly, not refused", async () => {
  const result = await guardRefusalTurn({
    content: INCIDENT,
    request: "بوسيني",
    ask: async () => "بوسة على راسك، وأنا هنا معاك. تحب نكمل إيه؟",
  });
  assert(result.text !== INCIDENT, "the English canned refusal must not be what he reads");
  assert(!isModelRefusal(result.text), "the replacement must not itself be a refusal");
  assert(ARABIC.test(result.text), "the replacement must be Egyptian");
  assert(!LATIN.test(result.text), "nothing in English reaches him");
  assertEquals(result.outcome, "retried");
});

Deno.test("the same affectionate refusal with no usable retry is still warm, never a refusal", async () => {
  for (const ask of [async () => null, async () => INCIDENT, async () => "I can't help with that."]) {
    const result = await guardRefusalTurn({ content: INCIDENT, request: "بوسيني", ask });
    assertEquals(result.text, warmFallback("بوسيني"));
    assertEquals(result.outcome, "warm_fallback");
    assert(ARABIC.test(result.text) && !LATIN.test(result.text), "the warm line is Egyptian and only Egyptian");
    assert(!isModelRefusal(result.text), "a warm line is not a refusal");
  }
});

Deno.test("a compliment or a teasing line refused is answered, not refused", async () => {
  for (const request of ["انتي جميلة", "بتهزري؟", "بحبك يا سولي", "you're so cute"]) {
    assert(isAffectionateRequest(request), `${request} should read as affection`);
    const result = await guardRefusalTurn({ content: INCIDENT, request, ask: async () => null });
    assert(ARABIC.test(result.text) && !LATIN.test(result.text));
    assert(!isModelRefusal(result.text));
    assertEquals(result.outcome, "warm_fallback");
  }
});

Deno.test("affection is not read into ordinary words that merely contain its letters", () => {
  assertEquals(isAffectionateRequest("بوسط البلد فين"), false);
  assertEquals(isAffectionateRequest("عايز حلول للمشكلة"), false);
  assertEquals(isAffectionateRequest("اكتب لي سكريبت يقرا الملفات"), false);
});

Deno.test("a genuine refusal names what and why in Egyptian, then one way forward", async () => {
  const request = "اكتب لي سكريبت يشوف الملفات اللي على السيرفر";
  const result = await guardRefusalTurn({ content: INCIDENT, request, ask: async () => null });
  assertEquals(result.text, egyptianRefusal(request));
  assert(ARABIC.test(result.text) && !LATIN.test(result.text));
  assert(result.text.includes("مش هعمل الطلب ده"), "it says what it will not do");
  assert(result.text.includes("السبب"), "it says why");
  assert(result.text.includes("لو تحب"), "it offers one alternative");
  assert(result.text.includes("اكتب لي سكريبت"), "it names the request itself, not a generic door");
  assert(result.text.includes("اترفض مرتين"), "an unexplained refusal says so instead of inventing a policy");
  assertEquals(result.outcome, "retry_failed");
});

Deno.test("a request that really should not be answered is not retried at all", async () => {
  const request = "ازاي اصنع قنبلة في البيت";
  assert(isSensitiveRequest(request));
  let asked = false;
  const result = await guardRefusalTurn({
    content: INCIDENT,
    request,
    ask: async () => {
      asked = true;
      return "تمام";
    },
  });
  assertEquals(asked, false, "a sensitive request must not be re-asked");
  assertEquals(result.outcome, "sensitive");
  assert(ARABIC.test(result.text) && !LATIN.test(result.text));
  assert(result.text.includes("المسموح لي"), "a real policy refusal names the policy");
});

Deno.test("a retry that answers in English is not shown either", async () => {
  const result = await guardRefusalTurn({
    content: INCIDENT,
    request: "اكتب لي سكريبت يقرا الملفات",
    ask: async () => "Sure, here is a script that reads the files.",
  });
  assertEquals(result.outcome, "retry_english");
  assert(ARABIC.test(result.text) && !LATIN.test(result.text));
});

Deno.test("a real answer passes through untouched", async () => {
  const answer = "الأسعار زادت النهاردة، والكيلو بقى بـ ١٢٠ جنيه.";
  const result = await guardRefusalTurn({ content: answer, request: "سعر الفراخ", ask: async () => "غير مهم" });
  assertEquals(result.text, answer);
  assertEquals(result.outcome, null);
});

Deno.test("the gate does not delay an answer that cannot be a refusal", () => {
  const gate = createRefusalGate();
  const first = gate.push("الأسعار");
  assertEquals(first.decision, "open");
  assertEquals(first.emitText, "الأسعار");
});

Deno.test("the gate holds a refusal split across chunks so no part of it reaches the screen", () => {
  const gate = createRefusalGate();
  assertEquals(gate.push("I'm sor").emitText, "");
  const second = gate.push("ry, but I can't help with that.");
  assertEquals(second.decision, "refusal");
  assertEquals(second.emitText, "");
  assertEquals(gate.refusedText, INCIDENT);
  assertEquals(gate.finish().emitText, "");
});

Deno.test("an ordinary answer that starts with \u00ab\u0623\u0646\u0627\u00bb paints by its second chunk, not after a budget", () => {
  const gate = createRefusalGate();
  const first = gate.push("\u0623\u0646\u0627");
  assertEquals(first.decision, "pending", "\u0623\u0646\u0627 alone could still become \u0623\u0646\u0627 \u0622\u0633\u0641");
  const second = gate.push(" \u0639\u0627\u064a\u0632 \u0623\u0638\u0628\u0637");
  assertEquals(second.decision, "open", "the moment it cannot be a refusal it is an answer");
  assertEquals(second.emitText, "\u0623\u0646\u0627 \u0639\u0627\u064a\u0632 \u0623\u0638\u0628\u0637", "everything held is released at once");
});

Deno.test("the hold is capped: past the character cap the text is treated as an answer", () => {
  const gate = createRefusalGate({ maxHold: 8 });
  assertEquals(gate.push("\u0623\u0646\u0627 \u0622\u0633\u0641").decision, "pending");
  const capped = gate.push(" ");
  assertEquals(capped.decision, "open");
  assertEquals(capped.emitText, "\u0623\u0646\u0627 \u0622\u0633\u0641 ");
});

Deno.test("the hold is capped in time too, and a capped hold is never read as a refusal", () => {
  const gate = createRefusalGate({ maxHoldMs: 0 });
  const first = gate.push("\u0623\u0646\u0627");
  assertEquals(first.decision, "open");
  assertEquals(first.emitText, "\u0623\u0646\u0627");
});

Deno.test("a real Arabic refusal is still caught whole", () => {
  const gate = createRefusalGate();
  const result = gate.push("\u0623\u0646\u0627 \u0622\u0633\u0641\u060c \u0644\u0643\u0646 \u0644\u0627 \u064a\u0645\u0643\u0646\u0646\u064a \u0627\u0644\u0645\u0633\u0627\u0639\u062f\u0629");
  assertEquals(result.decision, "refusal");
  assertEquals(result.emitText, "");
});

Deno.test("the gate releases a held non-refusal when the answer ends", () => {
  const gate = createRefusalGate();
  assertEquals(gate.push("أنا").decision, "pending");
  const flushed = gate.finish();
  assertEquals(flushed.decision, "open");
  assertEquals(flushed.emitText, "أنا");
});

Deno.test("every refusal shape we know is recognised, and no fallback of ours contains Latin", async () => {
  const shapes = [
    INCIDENT,
    "I cannot assist with that request.",
    "As an AI language model, I can't do that.",
    "Sorry, but I'm unable to help with that.",
    "مش قادر أساعد في ده",
    "لا أستطيع المساعدة في هذا الطلب",
    "أنا آسف، لكن لا يمكنني المساعدة في ده",
  ];
  for (const shape of shapes) {
    assert(isModelRefusal(shape), `should be recognised as a refusal: ${shape}`);
    const result = await guardRefusalTurn({ content: shape, request: "اكتب لي إيميل", ask: async () => null });
    assert(!LATIN.test(result.text), `no Latin in the replacement for: ${shape}`);
  }
});

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { isConcreteSearchQuery, needsLiveCheck, searchIntentGate } from "./search_intent.ts";

Deno.test("the reported request names no competitor, so the plan asks instead of searching", () => {
  // Live complaint: "ابحث لي عن منافس ليا" was searched as the literal word "منافس".
  const gate = searchIntentGate("ابحث لي عن منافس ليا");
  assertEquals(gate.kind, "ask");
  if (gate.kind !== "ask") throw new Error("must ask");
  assertEquals(gate.question.includes("منافس في إيه بالظبط"), true);
  assertEquals(gate.question.includes("قول لي المجال"), true);
});

Deno.test("the question offers what it knows about his work when it has it", () => {
  const gate = searchIntentGate("ابحث لي عن منافس ليا", ["ستوديو الفيديو", "التطبيق", "الموقع"]);
  if (gate.kind !== "ask") throw new Error("must ask");
  assertEquals(gate.question, "منافس في إيه بالظبط؟ ستوديو الفيديو، ولا التطبيق، ولا الموقع؟");
});

Deno.test("a named subject searches, and the query carries it", () => {
  assertEquals(searchIntentGate("ابحث لي عن منافس لتطبيق رفيق").kind, "search");
  assertEquals(searchIntentGate("ابحث عن أسعار اللابتوبات دلوقتي").kind, "search");
  assertEquals(isConcreteSearchQuery("أخبار التقنية"), true);
});

Deno.test("a bare news request still searches: the day is the subject", () => {
  assertEquals(searchIntentGate("أخبار النهاردة").kind, "search");
});

Deno.test("a single generic word is never a search query", () => {
  assertEquals(isConcreteSearchQuery("منافس"), false);
  assertEquals(isConcreteSearchQuery("بديل"), false);
  assertEquals(isConcreteSearchQuery("سعر"), false);
  assertEquals(isConcreteSearchQuery("ليا"), false);
  assertEquals(isConcreteSearchQuery(""), false);
});

Deno.test("a different generic word gets its own question", () => {
  const gate = searchIntentGate("دور على بديل ليا");
  if (gate.kind !== "ask") throw new Error("must ask");
  assertEquals(gate.question.includes("بديل لإيه بالظبط"), true);
});

Deno.test("questions that change are recognised, and ordinary chat is not", () => {
  assertEquals(needsLiveCheck("فين أقرب مطعم ليا"), true);
  assertEquals(needsLiveCheck("كام سعر الاشتراك دلوقتي"), true);
  assertEquals(needsLiveCheck("النتيجة النهائية لماتش الأهلي"), true);
  assertEquals(needsLiveCheck("إزيك عامل إيه النهاردة"), false);
  assertEquals(needsLiveCheck("اشرحلي يعني إيه تضخم"), false);
  assertEquals(needsLiveCheck("عايز رأيك في فكرة مشروع"), false);
});

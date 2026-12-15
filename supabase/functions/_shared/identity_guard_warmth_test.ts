// The guard exists to stop an unasked introduction, not to remove warmth.
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { stripUnsolicitedIdentity } from "./identity_guard.ts";

const ORDINARY = "اصل المشروع واقف عند حتة معينة، عايز اعرف السبب";

Deno.test("a warm opening that names her survives an ordinary question", () => {
  const reply = "أنا سولينا، ومش هسيبك لحد ما نخلص. المشروع واقف عند خطوة الاختبار.";
  assertEquals(stripUnsolicitedIdentity(reply, ORDINARY), reply);
});

Deno.test("a bare introduction on an ordinary question still goes", () => {
  const reply = "أنا سولينا، مساعدتك. المشروع واقف عند خطوة الاختبار.";
  assertEquals(stripUnsolicitedIdentity(reply, ORDINARY), "المشروع واقف عند خطوة الاختبار.");
});

Deno.test("a list of her surfaces still goes", () => {
  const reply = "المشروع واقف عند خطوة الاختبار. أنا موجودة على تليجرام والموقع والتطبيق.";
  assertEquals(stripUnsolicitedIdentity(reply, ORDINARY), "المشروع واقف عند خطوة الاختبار.");
});

Deno.test("a question about her keeps everything", () => {
  const reply = "أنا سولينا، مساعدتك. اسألني عن أي حاجة.";
  assertEquals(stripUnsolicitedIdentity(reply, "انت مين؟"), reply);
});

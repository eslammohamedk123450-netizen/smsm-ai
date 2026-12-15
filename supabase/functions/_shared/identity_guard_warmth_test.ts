// The guard exists to stop an unasked introduction, not to remove warmth.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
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

Deno.test("an introduction after a comma goes, and the greeting in front of it stays", () => {
  // What the model produced on 15 Dec, and this guard let through: the reply opened with a greeting,
  // so the anchored pattern never saw the introduction that came after the comma.
  const said = stripUnsolicitedIdentity("أهلاً بيك، أنا سولينا مساعدتك الذكية.", ORDINARY);
  assertEquals(said.includes("سولينا"), false, `an introduction survived: ${said}`);
  assert(said.includes("أهلاً بيك"), `the greeting in front of it was taken with it: ${said}`);
  // The same shape, a different opening in front of it.
  const second = stripUnsolicitedIdentity("تمام يا فندم، أنا سولينا مساعدتك.", ORDINARY);
  assertEquals(second.includes("سولينا"), false, `an introduction survived: ${second}`);
  assert(second.includes("تمام يا فندم"), `the words in front of it were taken: ${second}`);
});

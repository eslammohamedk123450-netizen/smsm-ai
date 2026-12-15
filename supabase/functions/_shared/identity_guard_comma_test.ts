// He objected to one sentence twice: «أنا سولينا مساعدتك الذكية». It passed the guard because the
// guard read a comma-joined reply as a single sentence and only ever looked at its first word.
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { opensWithSelfIntroduction, stripUnsolicitedIdentity } from "./identity_guard.ts";

const ORDINARY = "عايز اعرف السبب";

Deno.test("a greeting followed by an unasked introduction loses only the introduction", () => {
  const reply = "أهلاً بيك، أنا سولينا مساعدتك الذكية.";
  assertEquals(stripUnsolicitedIdentity(reply, ORDINARY), "أهلاً بيك");
});

Deno.test("the same sentence without the adjective, after a comma, also goes", () => {
  const reply = "أهلاً بيك، أنا سولينا مساعدتك.";
  assertEquals(stripUnsolicitedIdentity(reply, ORDINARY), "أهلاً بيك");
});

Deno.test("a bare introduction after a greeting goes", () => {
  const reply = "أهلاً بيك، أنا سولينا.";
  assertEquals(stripUnsolicitedIdentity(reply, ORDINARY), "أهلاً بيك");
});

Deno.test("a comma inside a warm sentence is not a sentence boundary", () => {
  const reply = "أنا سولينا، ومش هسيبك لحد ما نخلص. المشروع واقف عند خطوة الاختبار.";
  assertEquals(stripUnsolicitedIdentity(reply, ORDINARY), reply);
});

Deno.test("an answer to a question about her keeps the introduction", () => {
  const reply = "أهلاً بيك، أنا سولينا مساعدتك الذكية.";
  assertEquals(stripUnsolicitedIdentity(reply, "انت مين؟"), reply);
});

Deno.test("opensWithSelfIntroduction does not fire on warmth", () => {
  assertEquals(opensWithSelfIntroduction("أنا سولينا، ومش هسيبك"), false);
  assertEquals(opensWithSelfIntroduction("أنا سولينا مساعدتك الذكية."), true);
});

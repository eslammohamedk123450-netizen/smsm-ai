// A link sentence is only true when a link came with it.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { NO_CONNECT_LINK_REPLY, withoutEmptyLinkPromise } from "./connect_link.ts";

Deno.test("the v478 sentence loses the promise and gets the honest one", () => {
  // «اربطلي جوجل درايف» -> «يمكنك ربط حساب Google Drive عبر الرابط التالي:» and then nothing.
  const said = "يمكنك ربط حساب Google Drive عبر الرابط التالي:";
  const fixed = withoutEmptyLinkPromise(said);
  assertEquals(fixed.removed, true);
  assertEquals(fixed.text.includes("الرابط التالي"), false);
  assert(fixed.text.includes("مش قادرة أربط"), fixed.text);
  assertEquals(fixed.text.includes(NO_CONNECT_LINK_REPLY), true);
});

Deno.test("a reply that really carries the link is left exactly as it is", () => {
  const said = "الحساب لسه مش مربوط. افتح صفحة الربط دي:\nhttps://solina.suly.cloud/connect/googledrive?t=abc";
  const fixed = withoutEmptyLinkPromise(said);
  assertEquals(fixed.removed, false);
  assertEquals(fixed.text, said);
});

Deno.test("the rest of an answer survives losing the link sentence", () => {
  const said = "تمام، الدرايف فيه ملفاتك. تقدر تربطه عبر الرابط التالي: ولو عايز نبدأ بحاجة تانية قول لي.";
  const fixed = withoutEmptyLinkPromise(said);
  assertEquals(fixed.removed, true);
  assert(fixed.text.includes("الدرايف فيه ملفاتك"), fixed.text);
  assert(fixed.text.includes("مش قادرة أربط"), fixed.text);
});

Deno.test("ordinary talk about a link is not a promise", () => {
  for (const said of [
    "اللينك اللي بعتّه مش شغال.",
    "لو عايز، ابعتلي اللينك وأنا أقراه.",
    "افتح الرابط ده في المتصفح.",
  ]) {
    const fixed = withoutEmptyLinkPromise(said);
    assertEquals(fixed.removed, false, said);
  }
});

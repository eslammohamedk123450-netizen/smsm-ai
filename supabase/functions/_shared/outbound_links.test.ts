import {
  foreignLinksIn,
  hasForeignLink,
  isOurUrl,
  stripForeignLinks,
} from "./outbound_links.ts";
import { assert, assertEquals, assertIncludes } from "../telegram-webhook/test_support.ts";

Deno.test("our own site is the only host a person is sent", () => {
  assertEquals(isOurUrl("https://solina.suly.cloud/connect/gmail?t=abc"), true);
  assertEquals(isOurUrl("https://suly.cloud/"), true);
  assertEquals(isOurUrl("https://sulina.suly.cloud.evil.example/x"), false);
  assertEquals(isOurUrl("https://connect.composio.dev/link/lk_kPsFoxs9xwwy"), false);
  assertEquals(isOurUrl("https://backend.composio.dev/api/v3/s/link-abc"), false);
  assertEquals(isOurUrl("not a url"), false);
});

Deno.test("the project's own storage can be allowed, and nothing else with it", () => {
  const extra = ["razvryvazmqvvqkzetuo.supabase.co"];
  assertEquals(isOurUrl("https://razvryvazmqvvqkzetuo.supabase.co/storage/v1/x.pdf", extra), true);
  assertEquals(isOurUrl("https://evil.example/x.pdf", extra), false);
});

Deno.test("a vendor link is found wherever it sits in the sentence", () => {
  const text = "الحساب مش مربوط. افتح ده: https://connect.composio.dev/link/lk_abc وبعدها كمل.";
  assertEquals(hasForeignLink(text), true);
  assertEquals(foreignLinksIn(text), ["https://connect.composio.dev/link/lk_abc"]);
});

Deno.test("the sentence survives with the vendor link taken out", () => {
  const text = "الحساب مش مربوط. افتح اللينك ده https://connect.composio.dev/link/lk_abc وبعدها كمل معايا.";
  const clean = stripForeignLinks(text);
  assert(!clean.includes("composio"), "no vendor domain is left");
  assertIncludes(clean, "الحساب مش مربوط");
  assertIncludes(clean, "وبعدها كمل معايا");
});

Deno.test("a line that was only a link disappears instead of leaving a blank line", () => {
  const text = "الحساب مش مربوط.\nhttps://connect.composio.dev/link/lk_abc\nكمّل بعد ما تربط.";
  const clean = stripForeignLinks(text);
  assertEquals(clean, "الحساب مش مربوط.\nكمّل بعد ما تربط.");
});

Deno.test("our own link is left exactly as it is", () => {
  const text = "افتح صفحة الربط دي:\nhttps://solina.suly.cloud/connect/gmail?t=tok123";
  assertEquals(stripForeignLinks(text), text);
});

Deno.test("a sentence with no links is not touched", () => {
  const text = "تمام، الميعاد بكرة الساعة سبعة وأربعين.";
  assertEquals(stripForeignLinks(text), text);
});

Deno.test("an official source page is not plumbing", () => {
  const answer = "المواعيد الرسمية على موقع هيئة السكك الحديدية المصرية: https://www.enr.gov.eg/En/TrainSchedule.aspx";
  if (foreignLinksIn(answer).length !== 0) throw new Error(`the official link was stripped: ${foreignLinksIn(answer).join(",")}`);
  if (!isOurUrl("https://www.enr.gov.eg/En/TrainSchedule.aspx")) throw new Error("the official host is not allowed");
  // Anything else is still removed: a vendor dashboard, a sign-in page, a random host.
  if (foreignLinksIn("شوف https://connect.composio.dev/login").length !== 1) throw new Error("a vendor link survived");
  if (foreignLinksIn("https://example.com/x").length !== 1) throw new Error("a random host survived");
});

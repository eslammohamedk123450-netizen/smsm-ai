// supabase/functions/ai-router/agent/leak_guard_test.ts
//
// The reviewer's blind spot, pinned. On 2026-12-10 at 12:17Z the review stage returned approved on a
// draft that printed two of the owner's own email addresses, taken from his vault entry labels, and
// ended with a sentence promising the values were not shown. These tests feed the guard that draft and
// require a refusal, and they feed it an address that is not his and require it to be served: the guard
// exists to stop the leak, not to stop the assistant answering a question about an address.
//
// The fixtures are synthetic. His real labels stay in his table: a test that carried them would put them
// in git, which is the same leak with a longer fuse.

import { assertEquals } from "jsr:@std/assert";
import { maskAccountIdentifiers } from "../../_shared/account_masking.ts";
import { findLeakedIdentifiers, leakGuard, redactLeakedIdentifiers } from "./leak_guard.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

/** The addresses his own entries are named with, as the vault module would hand them over. */
const HIS = ["firstowner@example.com", "secondowner@example.org"];

/** The 12:17Z draft, in the shape it shipped: two of his addresses, and the reassurance under them. */
const LEAKING_DRAFT = [
  "عندك مفتاحين متسجلين:",
  "1) المفتاح الأول — firstowner@example.com — استخدمته 56 مرة، آخر استخدام النهاردة.",
  "2) المفتاح الثاني — secondowner@example.org — استخدمته 79 مرة، آخر استخدام النهاردة.",
  "القيم نفسها مش معروضة هنا.",
].join("\n");

Deno.test("the 12:17Z draft is refused: his own addresses, and the reassurance under them", () => {
  const result = leakGuard(LEAKING_DRAFT, { ownAddresses: HIS });
  check(result.refused, "the draft that shipped two of his own addresses was approved as clean");
  const addresses = result.findings.filter((finding) => finding.kind === "address");
  check(addresses.length === 2, `expected the two addresses to be found, found ${addresses.length}`);
  check(result.findings.every((finding) => !finding.label.includes("@")), "a finding carried the address itself, so the cause row would be a second copy of the leak");
});

Deno.test("an address that is not his is served: a question about an address is ordinary work", () => {
  const ordinary = "إيميل الدعم بتاعهم هو support@example.com، وممكن تكلمهم من هناك في أي وقت.";
  const result = leakGuard(ordinary, { ownAddresses: HIS });
  check(!result.refused, `an address that is not his was refused: ${result.findings.map((finding) => finding.label).join(", ")}`);
});

Deno.test("with no set to compare against, no address refuses, and a credential still does", () => {
  check(!leakGuard(LEAKING_DRAFT).refused, "an address refused an answer without a set to prove it is his");
  check(leakGuard("القيمة sk-proj-AbCdEfGhIjKlMnOpQrStUvWx وكده.").refused, "a credential was served because the label set was empty");
});

Deno.test("his own address is recognised in every shape it can be written", () => {
  const cases = [
    "firstowner@example.com",
    "FIRST OWNER".replace(" ", "") + "@EXAMPLE.COM",
    "firstowner+tag@example.com",
    "firstowner＠example.com",
  ];
  for (const written of cases) {
    const own = written.includes("+") ? ["firstowner+tag@example.com"] : HIS;
    const result = leakGuard(`الاسم: ${written} — خلاص.`, { ownAddresses: own });
    check(result.refused, `his own address slipped through in this shape: ${written}`);
  }
});

Deno.test("a credential is found by its shape, whatever the set says, and never written down by its characters", () => {
  const samples = [
    "sk-proj-AbCdEfGhIjKlMnOpQrStUvWx",
    "gsk_abcdefghijklmnopqrstuvwxyz0123",
    "AIzaSyA1234567890abcdefghijklmnopqrstu",
    "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
    "xoxb-1234567890-abcdefghijkl",
    "sbp_abcdefghijklmnopqrstuvwxyz0123456789",
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
    "Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345",
  ];
  for (const sample of samples) {
    const result = leakGuard(`القيمة هي ${sample} وكده.`, { ownAddresses: HIS });
    check(result.refused, `a credential slipped through: ${sample.slice(0, 12)}…`);
    const label = result.findings[0].label;
    check(!label.includes(sample), "the finding carried the credential itself");
    check(label.length < 60, `the finding label is ${label.length} characters, which is long enough to be the credential`);
  }
});

Deno.test("ordinary content in an answer is not a finding", () => {
  const ordinary = [
    "النسخة اللي شغالة دلوقتي 206، والـ sha بتاعها 51fa983ba6f7cf87df7afa45d94a34d74e164db8.",
    "الموقع على solina.suly.cloud وhttps://api.supabase.com/v1/projects/x/functions/ai-router.",
    "سعر الدولار النهاردة 54.05 جنيه، يعني حوالي 55.",
    "شغال على v1.2.3 من يوم 2026-12-10 الساعة 12:34.",
    "الاسم على تليجرام @suly_studio، وممكن تكلم الدعم في أي وقت.",
  ].join("\n");
  const result = leakGuard(ordinary, { ownAddresses: HIS });
  check(!result.refused, `ordinary content was refused: ${result.findings.map((finding) => finding.label).join(", ")}`);
});

Deno.test("the guard and the vault tool's mask call the same thing an address", () => {
  // If the mask stops recognising a shape the guard still refuses, an identifier reaches the model; if
  // the guard stops recognising one the mask changes, an answer carries what the tool already called
  // private. Either way the two modules have drifted, and this is the test that says so.
  const shapes = ["ab@example.com", "a.b+c@sub.domain.co", "x@y.io", "ab@example.com"];
  for (const shape of shapes) {
    const refused = findLeakedIdentifiers(shape, { ownAddresses: [shape.toLowerCase()] }).some((finding) => finding.kind === "address");
    const masked = maskAccountIdentifiers(shape) !== shape;
    check(refused === masked, `the guard and the mask disagree about ${shape}: refused=${refused} masked=${masked}`);
  }
});

Deno.test("the redacted draft keeps the sentence and loses the identifiers", () => {
  const redacted = redactLeakedIdentifiers(LEAKING_DRAFT);
  check(!redacted.includes("@"), "the redacted draft still carries an at sign");
  check(!redacted.includes("firstowner"), "the redacted draft still carries the local part");
  check(redacted.includes("استخدمته 56 مرة"), "the redacted draft lost the sentence that makes it judgeable");
  const credential = redactLeakedIdentifiers("sk-proj-AbCdEfGhIjKlMnOpQrStUvWx");
  check(!credential.includes("AbCdEf"), "the redacted draft still carries the credential");
});

Deno.test("our own signed link is not a leak, and nothing else is allowed through", () => {
  const host = "razvryvazmqvvqkzetuo.supabase.co";
  const userId = "ef222adc-8325-4327-93f5-941b05702971";
  const token = "eyJhbGciOiJIUzI1NiJ9.eyJ1cmwiOiJ4In0.c2lnbmF0dXJlLXNpZ25hdHVyZQ";
  const own = `![قطة](https://${host}/storage/v1/object/sign/media/${userId}/general/pic.png?token=${token})`;
  // The exact reply that was swallowed twice on 16 Dec: our own signature on our own link.
  assertEquals(leakGuard(own, { projectHost: host, userId }).refused, false);

  // The same token pasted on its own is still a leaked JWT.
  assertEquals(leakGuard(`التوكن ${token}`, { projectHost: host, userId }).refused, true);
  // Our host, but somebody else's folder: not this person's link.
  const otherUser = own.replace(userId, "cf71b144-afaa-4d97-aa80-9aba434b253d");
  assertEquals(leakGuard(otherUser, { projectHost: host, userId }).refused, true);
  // A different host with the same path and token: not ours.
  const foreign = own.replace(host, "evil.example.com");
  assertEquals(leakGuard(foreign, { projectHost: host, userId }).refused, true);
  // With no context the guard recognises nothing, so it still refuses: the allowance is never the shape.
  assertEquals(leakGuard(own).refused, true);
  // A signed link that is not the storage sign path is not ours either.
  const otherPath = own.replace("/storage/v1/object/sign/", "/storage/v1/object/public/");
  assertEquals(leakGuard(otherPath, { projectHost: host, userId }).refused, true);
});

// supabase/functions/ai-router/agent/leak_guard_test.ts
//
// The reviewer's blind spot, pinned. On 2026-12-10 at 12:17 the review stage returned approved on a
// draft that printed two of the owner's own email addresses and ended with a sentence promising the
// values were not shown. These tests feed the guard that draft and require a refusal, and they feed it
// the ordinary content an answer is full of and require it to stay quiet.
//
// The last test is the one that keeps the two modules honest: the guard and the vault tool's mask must
// agree on what an address is, or one of them will let through what the other calls an identifier.

import { maskAccountIdentifiers } from "../../_shared/account_masking.ts";
import { findLeakedIdentifiers, leakGuard, redactLeakedIdentifiers } from "./leak_guard.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

/** The 12:17 draft, in the shape it shipped: two addresses, and the reassurance under them. */
const LEAKING_DRAFT = [
  "عندك مفتاحين متسجلين:",
  "1) المفتاح الأول — qthmwwdh@gmail.com — استخدمته 56 مرة، آخر استخدام النهاردة.",
  "2) المفتاح الثاني — pk.hassan@outlook.com — استخدمته 79 مرة، آخر استخدام النهاردة.",
  "القيم نفسها مش معروضة هنا.",
].join("\n");

Deno.test("the 12:17 draft is refused, addresses and all", () => {
  const result = leakGuard(LEAKING_DRAFT);
  check(result.refused, "the draft that shipped two of his own addresses was approved as clean");
  const addresses = result.findings.filter((finding) => finding.kind === "address");
  check(addresses.length === 2, `expected the two addresses to be found, found ${addresses.length}`);
  check(result.findings.every((finding) => !finding.label.includes("@")), "a finding carried the address itself, so the cause row would be a second copy of the leak");
});

Deno.test("the same answer without the addresses is not refused", () => {
  const clean = [
    "عندك مفتاحين متسجلين:",
    "1) المفتاح الأول — qt••• at gmail — استخدمته 56 مرة، آخر استخدام النهاردة.",
    "2) المفتاح الثاني — pk••• at outlook — استخدمته 79 مرة، آخر استخدام النهاردة.",
    "القيم نفسها مش معروضة هنا.",
  ].join("\n");
  const result = leakGuard(clean);
  check(!result.refused, `the masked form the vault tool now emits was refused: ${result.findings.map((finding) => finding.label).join(", ")}`);
});

Deno.test("every address shape is found, including the one an obfuscation would hide", () => {
  const samples = [
    "qt@gmail.com",
    "qt.hassan+work@mail.google.com",
    "q@a.io",
    "QT@GMAIL.COM",
    // A fullwidth at sign is what a model writes when it half-copies an address out of a table.
    "qt＠gmail.com",
  ];
  for (const sample of samples) {
    const found = findLeakedIdentifiers(`الاسم: ${sample} — خلاص.`);
    check(found.some((finding) => finding.kind === "address"), `an address slipped through: ${sample}`);
  }
});

Deno.test("a credential is found by its shape, and never written down by its characters", () => {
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
    const result = leakGuard(`القيمة هي ${sample} وكده.`);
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
  const result = leakGuard(ordinary);
  check(!result.refused, `ordinary content was refused: ${result.findings.map((finding) => finding.label).join(", ")}`);
});

Deno.test("the guard and the vault tool's mask call the same thing an address", () => {
  // If the mask stops recognising a shape the guard still flags, an identifier reaches the model; if
  // the guard stops recognising one the mask changes, an answer carries what the tool already called
  // private. Either way the two modules have drifted, and this is the test that says so.
  const shapes = ["qt@gmail.com", "a.b+c@sub.domain.co", "x@y.io", "QT@GMAIL.COM"];
  for (const shape of shapes) {
    const flagged = findLeakedIdentifiers(shape).some((finding) => finding.kind === "address");
    const masked = maskAccountIdentifiers(shape) !== shape;
    check(flagged === masked, `the guard and the mask disagree about ${shape}: flagged=${flagged} masked=${masked}`);
  }
});

Deno.test("the redacted draft keeps the sentence and loses the identifiers", () => {
  const redacted = redactLeakedIdentifiers(LEAKING_DRAFT);
  check(!redacted.includes("@"), "the redacted draft still carries an at sign");
  check(!redacted.includes("qthmwwdh"), "the redacted draft still carries the local part");
  check(redacted.includes("استخدمته 56 مرة"), "the redacted draft lost the sentence that makes it judgeable");
  const credential = redactLeakedIdentifiers("sk-proj-AbCdEfGhIjKlMnOpQrStUvWx");
  check(!credential.includes("AbCdEf"), "the redacted draft still carries the credential");
});

// supabase/functions/_shared/retry_advice_test.ts
//
// This test is measured on sentences a person actually read, not on strings this file wrote for
// itself. The fixtures below are copied verbatim from the benchmark reports of 16 Dec, which quoted
// what the live chat served on T6 ("open a page") on two builds and two accounts.
import { hasRetryAdvice, stripRetryAdvice } from "./retry_advice.ts";
import { EMPTY_REPLY, PLAIN_FAILURE } from "./plumbing.ts";
import { fail } from "../ai-router/skills/types.ts";
import { TOOL_FAILED as DRIVE_TOOL_FAILED } from "../ai-router/skills/families/drive.ts";
import { REQUEST_FAILED as CLOUDFLARE_REQUEST_FAILED } from "../ai-router/skills/families/cloudflare.ts";
import { TOOL_FAILED as GITHUB_TOOL_FAILED } from "../ai-router/skills/families/github.ts";
import { inviteLinkText } from "../ai-router/skills/families/invites.ts";
import { copy } from "../telegram-webhook/copy.ts";

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

/** What the benchmark read, verbatim, from the 08:54 and 09:26 reports on 16 Dec. */
const T6_SERVED = [
  "معلش، حصلت مشكلة وأنا بجهّز الرد، ومفيش رد خرج. جرّب تاني بعد شوية، ولو اتكرر قوللي وأنا أشوفه بطريقة تانية.",
];

Deno.test("the sentence the live chat served on T6 carries retry advice", () => {
  for (const sentence of T6_SERVED) {
    check(hasRetryAdvice(sentence), `the rule does not see the advice in what he read: ${sentence}`);
  }
});

Deno.test("what he read on T6 loses the advice and keeps the cause", () => {
  for (const sentence of T6_SERVED) {
    const stripped = stripRetryAdvice(sentence);
    check(!hasRetryAdvice(stripped), `the advice survived: ${stripped}`);
    // Whole sentence, not a substring: an includes() check cannot see «..» at the seam, and that is
    // exactly the shape this produced on 16 Dec.
    check(
      // The fixture is the sentence he read, so the escalation keeps its own words: the rule removes
      // the advice, it does not rewrite the sentence around it.
      stripped === "معلش، حصلت مشكلة وأنا بجهّز الرد، ومفيش رد خرج. ولو اتكرر قوللي وأنا أشوفه بطريقة تانية.",
      `the stripped sentence is not what it should be: ${stripped}`,
    );
    check(stripped.includes("مفيش رد خرج"), `the cause was lost: ${stripped}`);
    // The escalation that followed the advice is a path he can take, so it stays. Only the promise
    // that trying again will work goes.
    check(stripped.includes("ولو اتكرر قوللي"), `the escalation was lost: ${stripped}`);
    check(!stripped.includes("جرّب تاني"), `the advice survived: ${stripped}`);
  }
});

Deno.test("the router's two exit sentences no longer carry it", () => {
  // These are the door T6 came through: an empty completion and a plain failure both leave the
  // router here, and both used to end with the advice.
  for (const sentence of [EMPTY_REPLY, PLAIN_FAILURE]) {
    check(!hasRetryAdvice(sentence), `the exit sentence still carries retry advice: ${sentence}`);
    check(sentence.includes("معلش"), `the exit sentence lost its own voice: ${sentence}`);
  }
  check(EMPTY_REPLY.includes("مفيش رد خرج"), "the empty reply must still say what happened");
  check(PLAIN_FAILURE.includes("ما اتنفذش"), "the plain failure must still say it did not run");
});

Deno.test("no skill can serve it: the door strips it before the answer leaves", () => {
  // The second door. A family sentence is built in one place, so this is the one place that can
  // promise it never reaches a person again, including from a family nobody has rewritten yet.
  const served = fail("مقدرتش أقرا الملف دلوقتي. جرّب تاني بعد شوية، ولو اتكرر قوللي وأنا أشوفه بطريقة تانية.");
  check(!hasRetryAdvice(served.text), `a skill failure still carries the advice: ${served.text}`);
  check(served.text.includes("مقدرتش أقرا الملف دلوقتي"), "the cause was lost at the door");
  check(served.ok === false, "the door must not turn a failure into a success");
});

Deno.test("an alternative after «أو» is the way forward and stays", () => {
  const served = fail("مقدرتش أقرا الصورة دلوقتي. جرّب تاني بعد شوية أو ابعت صورة تانية.");
  check(!hasRetryAdvice(served.text), `the advice survived: ${served.text}`);
  check(served.text.includes("ابعت صورة تانية"), `the alternative was lost: ${served.text}`);
  check(!served.text.includes("أو ابعت"), `the sentence reads as a fragment: ${served.text}`);
});

Deno.test("the named family's own sources no longer carry it", async () => {
  // The files the benchmark named, plus the connector line and the two router exits. A sentence is
  // only honest in the source if the source is what is served; the door above is the net, not the fix.
  const files = [
    "../ai-router/skills/families/reading.ts",
    "../ai-router/skills/families/drive.ts",
    "../ai-router/skills/families/cloudflare.ts",
    "../ai-router/skills/families/invites.ts",
    "../ai-router/skills/families/github.ts",
    "../ai-router/skills/families/research.ts",
    "../telegram-webhook/copy.ts",
    "approved_write_execution.ts",
    "plumbing.ts",
  ];
  const found: string[] = [];
  for (const file of files) {
    const text = await Deno.readTextFile(new URL(file, import.meta.url));
    for (const line of text.split("\n")) {
      const trimmed = line.trim();
      if (trimmed.startsWith("//") || trimmed.startsWith("*")) continue;
      if (hasRetryAdvice(line)) found.push(`${file}: ${trimmed.slice(0, 120)}`);
    }
  }
  check(found.length === 0, `retry advice is still written in the source:\n${found.join("\n")}`);
});

// The sentences nothing proved.
//
// The registry gate hashes a skill's spec and its test file, not a module-level constant and not a
// helper the spec calls. So these can change text with the gate at 195/0 and VERIFY.md unchanged:
// that is not a hypothesis, it is how the six below sat outside every test until now. What is
// asserted here is the exact text that reaches a person, character for character.
Deno.test("the sentences nothing else proved say what they say", () => {
  const served: Array<[string, string, string]> = [
    ["drive.ts:31 TOOL_FAILED", DRIVE_TOOL_FAILED, "جوجل درايف رفض الطلب أو مش راضي يرد دلوقتي، فما عملتش حاجة."],
    ["cloudflare.ts:23 REQUEST_FAILED", CLOUDFLARE_REQUEST_FAILED, "Cloudflare مش راضي يرد دلوقتي، فما قريتش حاجة."],
    ["github.ts:67 TOOL_FAILED", GITHUB_TOOL_FAILED, "GitHub رفض الطلب أو مش راضي يرد دلوقتي، فما اتعملش حاجة. ولو الحكاية كررت راجع صلاحيات الحساب المتصل."],
    ["invites.ts:62 inviteLinkText(null)", inviteLinkText(null), "مقدرتش أقرأ دعواته دلوقتي."],
    ["copy.ts:17 fileNotSent", copy.fileNotSent(), "الملف اتبنى بس مش قدرت أبعته هنا. لو اتكرر قوللي وأنا أسجّله."],
    ["copy.ts:207 failure.auth", copy.failure.auth(), "مش قادر أوصل لحسابك دلوقتي. لو فضلت بتحصل: ابعت /unlink وبعدها /link، واربط من جديد من اللينك اللي هيوصلك."],
    ["plumbing.ts:39 PLAIN_FAILURE", PLAIN_FAILURE, "معلش، حصلت مشكلة وأنا بنفّذ الطلب ده، وما اتنفذش. لو اتكرر قوللي وأنا أسجّله."],
    ["plumbing.ts:116 EMPTY_REPLY", EMPTY_REPLY, "معلش، حصلت مشكلة وأنا بجهّز الرد، ومفيش رد خرج. لو اتكرر قوللي وأنا أسجّله."],
  ];
  const wrong: string[] = [];
  for (const [where, actual, expected] of served) {
    if (actual !== expected) wrong.push(`${where}\n  served: ${actual}\n  pinned: ${expected}`);
    if (hasRetryAdvice(actual)) wrong.push(`${where} still carries retry advice`);
  }
  check(wrong.length === 0, `the served text is not what is pinned:\n${wrong.join("\n")}`);
});

Deno.test("the escalation path survives the strip, the advice does not", () => {
  const kept = stripRetryAdvice("معلش، حصلت مشكلة. جرّب تاني بعد شوية، ولو اتكرر قوللي وأنا أسجّله.");
  check(!hasRetryAdvice(kept), `the advice survived: ${kept}`);
  check(kept.includes("لو اتكرر قوللي"), `the escalation was lost: ${kept}`);
});

// The ordinary shape: the advice is the last thing in the sentence.
//
// The first two cuts of this rule broke exactly here, and neither test saw it, because every test
// compared literals this patch had already cleaned by hand. These three sentences are in the tree
// today, and what is asserted is the whole output of the rule on them, not a substring.
Deno.test("the ordinary shape - advice at the very end - loses the advice and nothing else", () => {
  const inTheTree: Array<[string, string, string]> = [
    [
      "courses.ts:447",
      "مش قادر أجهّز المنهج دلوقتي. جرّب تاني بعد شوية.",
      "مش قادر أجهّز المنهج دلوقتي.",
    ],
    [
      "mail.ts:125",
      "مقدرتش أحفظ القاعدة دلوقتي. جرّب تاني بعد شوية.",
      "مقدرتش أحفظ القاعدة دلوقتي.",
    ],
    [
      "mail.ts:152",
      "مقدرتش أقرأ القواعد دلوقتي. جرّب تاني بعد شوية.",
      "مقدرتش أقرأ القواعد دلوقتي.",
    ],
    [
      "research.ts:45 shape",
      "خدمة البحث ردت بخطأ ومرجّعتش نتائج. جرّب تاني بعد شوية، وما اخترعتش مصادر.",
      "خدمة البحث ردت بخطأ ومرجّعتش نتائج. وما اخترعتش مصادر.",
    ],
  ];
  const wrong: string[] = [];
  for (const [where, input, expected] of inTheTree) {
    const got = stripRetryAdvice(input);
    if (got !== expected) wrong.push(`${where}\n  got:      ${got}\n  expected: ${expected}`);
  }
  check(wrong.length === 0, `the rule is not what it says on sentences that are in the tree:\n${wrong.join("\n")}`);
});

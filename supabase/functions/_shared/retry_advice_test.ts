// supabase/functions/_shared/retry_advice_test.ts
//
// This test is measured on sentences a person actually read, not on strings this file wrote for
// itself. The fixtures below are copied verbatim from the benchmark reports of 16 Dec, which quoted
// what the live chat served on T6 ("open a page") on two builds and two accounts.
import { hasRetryAdvice, stripRetryAdvice } from "./retry_advice.ts";
import { EMPTY_REPLY, PLAIN_FAILURE } from "./plumbing.ts";
import { fail } from "../ai-router/skills/types.ts";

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
    check(stripped.includes("مفيش رد خرج"), `the cause was lost: ${stripped}`);
    check(!stripped.includes("ولو اتكرر"), `the filler survived: ${stripped}`);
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

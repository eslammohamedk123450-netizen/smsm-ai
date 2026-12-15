// The paragraph summary and his mail bodies, against the filter that serves read turns.
//
// 14 Dec 00:19: a completed Gmail read was summarized into one paragraph, and the filter at the exit
// replaced it with «قريت من الحساب فعلاً، بس ماقدرتش أكتب لك الرد». Nothing failed. The answer carried
// his mail - a GitHub subject and body that say «Verify Edge Function deployment artifacts» - and the
// plumbing patterns read that as us narrating our own machinery.
//
// The guard exists to stop our machinery leaking, not to censor his inbox. Two things changed: a
// quoted span is now removed with its depth counted, so a title that quotes a word inside itself no
// longer leaves the rest of his mail exposed; and a composed answer's own data line («مكتوب فيها:»)
// is removed before the question is asked, the way a quoted span already was.
//
// The filter under test is the one that ships, imported rather than copied, so this is a regression
// proof and not a test written to pass. BEFORE_FIX below is the filter that served until this fix; it
// is asserted to eat both answers, which is what makes the two tests above it real regressions.
import { assert, assertEquals } from "jsr:@std/assert";
import { READ_WORKED_NO_ANSWER } from "./plumbing.ts";
import { serveAnswer } from "./served_answer.ts";

const PLUMBING_PATTERNS: RegExp[] = [
  /أدوات/i,
  /أداة/,
  /\btools?\b/i,
  /\btool[_\s]?call/i,
  /\bendpoint/i,
  /\bprovider\b/i,
  /\bstatus\s*code/i,
  /\bHTTP\s*[45]\d\d\b/i,
  /\b[45]\d\d\s*(internal server|bad request|unauthorized|forbidden|error)/i,
  /\bstack\s*trace/i,
  /\bsupabase\b/i,
  /\bedge function\b/i,
  /\bRPC\b/,
];

/** The filter as it was deployed at 00:26 on 14 Dec: one quote pair, no data-line exemption. */
function beforeFix(text: string): string {
  const clean = String(text ?? "").trim();
  if (!clean) return READ_WORKED_NO_ANSWER;
  const has = (value: string): boolean => {
    const unquoted = value.replace(/«[^»]*»/gu, " ");
    return PLUMBING_PATTERNS.some((pattern) => pattern.test(unquoted));
  };
  if (!has(clean)) return clean;
  const sentences = clean.split(/(?<=[.!؟\n])\s+/).map((part) => part.trim()).filter(Boolean);
  const joined = sentences.filter((sentence) => !has(sentence)).join(" ").trim();
  if (joined.length >= 12) return joined;
  return READ_WORKED_NO_ANSWER;
}

// The paragraph the deployed composer wrote at 00:19 on 14 Dec, bodies unquoted: this is the input the
// old filter ate, kept verbatim so the regression below is measured against the real text.
const DEPLOYED_PARAGRAPH = "**جيميلك: 3 رسائل**\n\nعندك 3 رسائل: من eslammohamedk123450-netizen، «[eslammohamedk123450-netizen/smsm-ai] PR run failed: Verify Agent task runtime - fix(memory): «سفري» is «سفر», so the matcher stems both sides (0a2caa2)»، بتاريخ 2026-12-13، ومن eslammohamedk123450-netizen، «[eslammohamedk123450-netizen/smsm-ai] Run failed: Verify Edge Function deployment artifacts - release/v1 (383c583)»، بتاريخ 2026-12-13، ومن github-actions[bot]، «Re: [eslammohamedk123450-netizen/smsm-ai] fix(memory): a personal fact answers before a search does (PR #247)»، بتاريخ 2026-12-13. [eslammohamedk123450-netizen/smsm-ai] Verify Agent task runtime workflow run Verify Edge Function deployment artifacts workflow run a personal fact answers before a search does";

// The same paragraph in the shape the composer sent after the fix: each body quoted, which is what the
// filter exempts. The composer is gone - the rows go to the model now - so what is left to prove here is
// the filter's half: a reply carrying his mail still reaches him.
const FIXED_PARAGRAPH = "**جيميلك: 3 رسائل**\n\nعندك 3 رسائل: من eslammohamedk123450-netizen، «[eslammohamedk123450-netizen/smsm-ai] PR run failed: Verify Agent task runtime - fix(memory): «سفري» is «سفر», so the matcher stems both sides (0a2caa2)»، بتاريخ 2026-12-13، ومن eslammohamedk123450-netizen، «[eslammohamedk123450-netizen/smsm-ai] Run failed: Verify Edge Function deployment artifacts - release/v1 (383c583)»، بتاريخ 2026-12-13، ومن github-actions[bot]، «Re: [eslammohamedk123450-netizen/smsm-ai] fix(memory): a personal fact answers before a search does (PR #247)»، بتاريخ 2026-12-13. «[eslammohamedk123450-netizen/smsm-ai] Verify Agent task runtime workflow run» «Verify Edge Function deployment artifacts workflow run» «a personal fact answers before a search does»";

const LIST_NAMED_MACHINERY = "**جيميلك: 5 رسائل**\n\n1. GitHub، «Run failed: Verify Edge Function deployment artifacts (0)»، 2026-12-13\n   مكتوب فيها: RPC call to supabase timed out in the Edge Function, run again\n\n2. GitHub، «Run failed: Verify Edge Function deployment artifacts (1)»، 2026-12-13\n   مكتوب فيها: RPC call to supabase timed out in the Edge Function, run again\n\n3. GitHub، «Run failed: Verify Edge Function deployment artifacts (2)»، 2026-12-13\n   مكتوب فيها: RPC call to supabase timed out in the Edge Function, run again\n\n4. GitHub، «Run failed: Verify Edge Function deployment artifacts (3)»، 2026-12-13\n   مكتوب فيها: RPC call to supabase timed out in the Edge Function, run again\n\n5. GitHub، «Run failed: Verify Edge Function deployment artifacts (4)»، 2026-12-13\n   مكتوب فيها: RPC call to supabase timed out in the Edge Function, run again";

Deno.test("the paragraph summary survives the read filter", () => {
  // The paragraph in the shape the composer sent after the fix: his mail quoted, the count intact.
  const paragraph = FIXED_PARAGRAPH;
  const served = serveAnswer(paragraph, { readWorked: true });
  assert(served !== READ_WORKED_NO_ANSWER, `the filter replaced the paragraph: ${served}`);
  assertEquals(served, paragraph, `the filter rewrote the paragraph: ${served}`);
  assert(served.includes("Verify Edge Function deployment artifacts workflow run"), `his mail body is gone: ${served}`);
  assert(served.includes("3 رسائل"), `the count is gone: ${served}`);
});

Deno.test("a mail body that says supabase and RPC survives the read filter", () => {
  const list = LIST_NAMED_MACHINERY;
  assert(list.includes("supabase") && list.includes("RPC"), `his body is not in the answer: ${list}`);
  const served = serveAnswer(list, { readWorked: true });
  assert(served !== READ_WORKED_NO_ANSWER, `the filter replaced the answer: ${served}`);
  assertEquals(served, list, `the filter rewrote the answer: ${served}`);
  assert(served.includes("supabase"), `his own words did not survive: ${served}`);
});

Deno.test("the filter before this fix ate both answers, which is the regression", () => {
  // The paragraph exactly as the deployed composer wrote it at 00:19: his mail read out unquoted.
  // The paragraph was rewritten rather than replaced: the sentence that carries what each mail says was
  // dropped, so he read three senders and three subjects and not one word of the mail itself.
  assert(beforeFix(DEPLOYED_PARAGRAPH) !== DEPLOYED_PARAGRAPH, "the old filter kept the paragraph, so this is not a regression");
  assert(
    !beforeFix(DEPLOYED_PARAGRAPH).includes("Verify Edge Function deployment artifacts workflow run"),
    "the old filter kept his mail body, so this is not a regression",
  );
  const list = LIST_NAMED_MACHINERY;
  // The list shape was rewritten rather than replaced: the sentence carrying his body was dropped
  // and he read five mails with no word of what any of them says.
  assert(beforeFix(list) !== list, "the old filter kept the list unchanged, so this is not a regression");
});

Deno.test("narration outside his data is still caught", () => {
  // The exemption is his data and nothing else: the same words in our own sentence are still plumbing.
  const narrated = "الأداة رجعت ٣ رسائل من supabase بعد ما الـ endpoint رجّع 500.";
  assertEquals(serveAnswer(narrated, { readWorked: true }), READ_WORKED_NO_ANSWER, "a narration of the tool survived");
  assertEquals(
    serveAnswer("القراءة تمت من supabase عبر RPC.", { readWorked: true }),
    READ_WORKED_NO_ANSWER,
    "a sentence about our own stack survived",
  );
});

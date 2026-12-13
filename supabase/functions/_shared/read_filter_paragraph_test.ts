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
import { composeConnectorReadAnswer } from "./composio.ts";
import { plainReplyAfterRead, READ_WORKED_NO_ANSWER } from "./plumbing.ts";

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

// The three rows the summary turn actually held, from its own step-0 result on 14 Dec 00:19.
const RECORDS = {
  source: "gmail",
  records: [
    {
      date: "2026-12-13T21:30:34Z",
      title: "[eslammohamedk123450-netizen/smsm-ai] PR run failed: Verify Agent task runtime - fix(memory): «سفري» is «سفر», so the matcher stems both sides (0a2caa2)",
      sender: "eslammohamedk123450-netizen <notifications@github.com>",
      content: "[eslammohamedk123450-netizen/smsm-ai] Verify Agent task runtime workflow run",
    },
    {
      date: "2026-12-13T20:41:02Z",
      title: "[eslammohamedk123450-netizen/smsm-ai] Run failed: Verify Edge Function deployment artifacts - release/v1 (383c583)",
      sender: "eslammohamedk123450-netizen <notifications@github.com>",
      content: "Verify Edge Function deployment artifacts workflow run",
    },
    {
      date: "2026-12-13T19:58:11Z",
      title: "Re: [eslammohamedk123450-netizen/smsm-ai] fix(memory): a personal fact answers before a search does (PR #247)",
      sender: "github-actions[bot] <notifications@github.com>",
      content: "a personal fact answers before a search does",
    },
  ],
};

// The paragraph answer the deployed composer wrote on 14 Dec 00:19, kept as the input the filter ate.
const DEPLOYED_PARAGRAPH = "**جيميلك: 3 رسائل**\n\nعندك 3 رسائل: من eslammohamedk123450-netizen، «[eslammohamedk123450-netizen/smsm-ai] PR run failed: Verify Agent task runtime - fix(memory): «سفري» is «سفر», so the matcher stems both sides (0a2caa2)»، بتاريخ 2026-12-13، ومن eslammohamedk123450-netizen، «[eslammohamedk123450-netizen/smsm-ai] Run failed: Verify Edge Function deployment artifacts - release/v1 (383c583)»، بتاريخ 2026-12-13، ومن github-actions[bot]، «Re: [eslammohamedk123450-netizen/smsm-ai] fix(memory): a personal fact answers before a search does (PR #247)»، بتاريخ 2026-12-13. [eslammohamedk123450-netizen/smsm-ai] Verify Agent task runtime workflow run Verify Edge Function deployment artifacts workflow run a personal fact answers before a search does";

const PARAGRAPH_REQUEST = "لخصلي آخر ٣ إيميلات وصلوني في فقرة واحدة";
const LIST_REQUEST = "اخر خمس ايميلات في الجيميل";

// A mail body that names the machinery, from a real kind of mail he gets: a failed run notice.
const BODY_NAMED_MACHINERY = "RPC call to supabase timed out in the Edge Function, run again";

function inboxWithBody(body: string, count = 5) {
  const messages = [];
  for (let index = 0; index < count; index += 1) {
    messages.push({
      message_id: String(index + 1),
      from: `GitHub <noreply${index}@github.com>`,
      subject: `Run failed: Verify Edge Function deployment artifacts (${index})`,
      date: "2026-12-13T20:41:02Z",
      body,
    });
  }
  return { data: { messages } };
}

Deno.test("the paragraph summary survives the read filter", () => {
  const paragraph = composeConnectorReadAnswer("gmail", PARAGRAPH_REQUEST, RECORDS);
  assert(paragraph !== null, "the composer wrote nothing for three records");
  const served = plainReplyAfterRead(paragraph!);
  assert(served !== READ_WORKED_NO_ANSWER, `the filter replaced the paragraph: ${served}`);
  assertEquals(served, paragraph, `the filter rewrote the paragraph: ${served}`);
  assert(served.includes("Verify Edge Function deployment artifacts workflow run"), `his mail body is gone: ${served}`);
  assert(served.includes("3 رسائل"), `the count is gone: ${served}`);
});

Deno.test("a mail body that says supabase and RPC survives the read filter", () => {
  const list = composeConnectorReadAnswer("gmail", LIST_REQUEST, inboxWithBody(BODY_NAMED_MACHINERY));
  assert(list !== null, "the composer wrote nothing for five records");
  assert(list.includes("supabase") && list.includes("RPC"), `his body is not in the answer: ${list}`);
  const served = plainReplyAfterRead(list!);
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
  const list = composeConnectorReadAnswer("gmail", LIST_REQUEST, inboxWithBody(BODY_NAMED_MACHINERY))!;
  // The list shape was rewritten rather than replaced: the sentence carrying his body was dropped
  // and he read five mails with no word of what any of them says.
  assert(beforeFix(list) !== list, "the old filter kept the list unchanged, so this is not a regression");
});

Deno.test("narration outside his data is still caught", () => {
  // The exemption is his data and nothing else: the same words in our own sentence are still plumbing.
  const narrated = "الأداة رجعت ٣ رسائل من supabase بعد ما الـ endpoint رجّع 500.";
  assertEquals(plainReplyAfterRead(narrated), READ_WORKED_NO_ANSWER, "a narration of the tool survived");
  assertEquals(
    plainReplyAfterRead("القراءة تمت من supabase عبر RPC."),
    READ_WORKED_NO_ANSWER,
    "a sentence about our own stack survived",
  );
});

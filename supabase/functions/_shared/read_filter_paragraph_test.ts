// The paragraph summary, against the filter that serves read turns.
//
// This is a faithful copy of the deployed plainReplyAfterRead and its PLUMBING_PATTERNS, taken from the
// ai-router bundle on 14 Dec 00:26, so the test exercises the filter that is live rather than one we
// wrote to pass. If the paragraph is what the filter eats, this test is red today and green when the
// filter is fixed. If it is green, the filter is exonerated and the loss is upstream of it.
import { assert } from "jsr:@std/assert";
import { composeConnectorReadAnswer } from "./composio.ts";

const READ_WORKED_NO_ANSWER = "READ_WORKED_NO_ANSWER_SENTINEL";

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

function hasPlumbing(text: string): boolean {
  if (!text) return false;
  const unquoted = text.replace(/«[^»]*»/gu, " ");
  return PLUMBING_PATTERNS.some((pattern) => pattern.test(unquoted));
}

function fixCodeSwitch(text: string): string {
  return text;
}

function plainReplyAfterRead(text: string): string {
  const clean = String(text ?? "").trim();
  if (!clean) return READ_WORKED_NO_ANSWER;
  if (!hasPlumbing(clean)) return fixCodeSwitch(clean);
  const sentences = clean.split(/(?<=[.!؟\n])\s+/).map((part) => part.trim()).filter(Boolean);
  const kept = sentences.filter((sentence) => !hasPlumbing(sentence));
  const joined = kept.join(" ").trim();
  if (joined.length >= 12) return fixCodeSwitch(joined);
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

Deno.test("the paragraph summary survives the deployed read filter", () => {
  const asked = "لخصلي آخر ٣ إيميلات وصلوني في فقرة واحدة";
  const paragraph = composeConnectorReadAnswer("gmail", asked, RECORDS);
  assert(paragraph !== null, "the composer wrote nothing for three records");
  const served = plainReplyAfterRead(paragraph!);
  assert(served !== READ_WORKED_NO_ANSWER, `the filter replaced the paragraph: ${served}`);
  assert(served === paragraph, `the filter rewrote the paragraph: ${served}`);
  assert(served.includes("github.com"), served);
});

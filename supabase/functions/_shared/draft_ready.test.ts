// Tests for the summarizer skip decision.
import { draftNeedsSummarizer } from "./draft_ready.ts";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

Deno.test("a finished prose draft does not need the summarizer", () => {
  assert(!draftNeedsSummarizer("سجل سعر الدولار اليوم (10 ديسمبر 2026) في البنك المركزي 48.20 جنيه للشراء و48.35 جنيه للبيع."), "arabic prose");
  assert(!draftNeedsSummarizer("إليك أهم 3 أخبار:\n1. أعلنت OpenAI عن نموذج جديد.\n2. استثمرت Nvidia 2 مليار دولار.\n3. أضافت جوجل ذاكرة أطول."), "numbered arabic prose");
  assert(!draftNeedsSummarizer("HTTP is plain text and HTTPS is HTTP inside TLS, so the traffic is encrypted."), "english prose");
});

Deno.test("a draft that is not an answer yet still goes through the summarizer", () => {
  assert(draftNeedsSummarizer(""), "empty");
  assert(draftNeedsSummarizer("ok"), "too short");
  assert(draftNeedsSummarizer('{"action":"respond","answer":"..."}'), "json object");
  assert(draftNeedsSummarizer('["a","b"]'), "json array");
  assert(draftNeedsSummarizer('"answer": "سعر الدولار 48.20"'), "raw key");
  assert(draftNeedsSummarizer("```json\n{\"a\":1}\n```"), "fenced block");
  assert(draftNeedsSummarizer("س".repeat(4001)), "over the length bound");
});

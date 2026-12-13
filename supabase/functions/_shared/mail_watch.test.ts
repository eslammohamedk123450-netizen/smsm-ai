import { assertEquals, assertMatch } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  buildAlertText,
  buildPauseText,
  cursorOf,
  gmailQueryFor,
  newForRule,
  readMessages,
  ruleMatches,
  seenIdsOf,
  type MailMessage,
  type MailRule,
} from "./mail_watch.ts";

function rule(over: Partial<MailRule> = {}): MailRule {
  return {
    id: "r1",
    user_id: "u1",
    name: "شركات التوظيف",
    watch_kind: "sender",
    watch_value: "jobs.example.com",
    action: "tell",
    state: "active",
    cadence_minutes: 10,
    cursor_at: "2026-12-13T09:00:00.000Z",
    seen_ids: [],
    ...over,
  };
}

function message(over: Partial<MailMessage> = {}): MailMessage {
  return {
    id: "m1",
    threadId: "t1",
    subject: "فرصة عمل",
    from: "Recruiter <hr@jobs.example.com>",
    receivedAt: "2026-12-13T10:00:00.000Z",
    snippet: "شوفنا السي في بتاعك",
    labels: ["INBOX"],
    ...over,
  };
}

Deno.test("mail watch: a sender rule matches the address inside the display name, and its domain", () => {
  assertEquals(ruleMatches(rule(), message()), true);
  assertEquals(ruleMatches(rule({ watch_value: "hr@jobs.example.com" }), message()), true);
  assertEquals(ruleMatches(rule({ watch_value: "other.example.com" }), message()), false);
});

Deno.test("mail watch: subject and label rules read the message, and an empty value matches nothing", () => {
  assertEquals(ruleMatches(rule({ watch_kind: "subject", watch_value: "فرصة" }), message()), true);
  assertEquals(ruleMatches(rule({ watch_kind: "subject", watch_value: "عزيمة" }), message()), false);
  assertEquals(ruleMatches(rule({ watch_kind: "label", watch_value: "inbox" }), message()), true);
  assertEquals(ruleMatches(rule({ watch_kind: "sender", watch_value: null }), message()), false);
  assertEquals(ruleMatches(rule({ watch_kind: "any", watch_value: null }), message()), true);
});

Deno.test("mail watch: only messages past the cursor and not already seen are new", () => {
  const batch = [
    message({ id: "old", receivedAt: "2026-12-13T08:00:00.000Z" }),
    message({ id: "at-cursor", receivedAt: "2026-12-13T09:00:00.000Z" }),
    message({ id: "new", receivedAt: "2026-12-13T10:00:00.000Z" }),
  ];
  assertEquals(newForRule(rule(), batch).map((m) => m.id), ["at-cursor", "new"]);
  assertEquals(newForRule(rule({ seen_ids: ["new"] }), batch).map((m) => m.id), ["at-cursor"]);
  assertEquals(newForRule(rule({ cursor_at: null }), batch).length, 3);
});

Deno.test("mail watch: the cursor is the newest message the batch carried, never the clock", () => {
  assertEquals(cursorOf([message({ receivedAt: "2026-12-13T10:00:00.000Z" }), message({ id: "m2", receivedAt: "2026-12-13T11:30:00.000Z" })]), "2026-12-13T11:30:00.000Z");
  assertEquals(cursorOf([]), null);
  assertEquals(cursorOf([message({ receivedAt: null })]), null);
  assertEquals(seenIdsOf([message({ id: "a" }), message({ id: "b" })]), ["a", "b"]);
});

Deno.test("mail watch: the provider's answer is read whatever shape it is nested in", () => {
  const flat = { messages: [{ messageId: "1", subject: "s", sender: "a@b.c", messageTimestamp: 1797120000 }] };
  const nested = { response_data: { data: { messages: [{ message_id: "2", subject: "x", sender: "d@e.f" }] } } };
  assertEquals(readMessages(flat).map((m) => m.id), ["1"]);
  assertEquals(readMessages(nested).map((m) => m.id), ["2"]);
  assertEquals(readMessages({ messages: [] }), []);
  assertEquals(readMessages(null), []);
  assertEquals(readMessages({ response_data: { messages: [{ subject: "no id" }] } }), []);
});

Deno.test("mail watch: the alert names what arrived, why it matched, and never claims an action", () => {
  const text = buildAlertText({ rule: rule(), message: message() });
  assertMatch(text, /وصل إيميل من/);
  assertMatch(text, /الموضوع: فرصة عمل/);
  assertMatch(text, /المطابقة: أي إيميل من jobs\.example\.com/);
  assertMatch(text, /تحب ألخّصه أو أجهّز رد/);
  assertEquals(/بعتلك|أرسلت|حفظت/.test(text), false);
});

Deno.test("mail watch: a draft alert says the draft waits for his word", () => {
  const text = buildAlertText({ rule: rule({ action: "draft" }), message: message(), body: "مسودة الرد" });
  assertMatch(text, /مسودة الرد/);
  assertMatch(text, /قول «احفظها»/);
  assertMatch(text, /مش هبعت حاجة/);
});

Deno.test("mail watch: a check that cannot run says so in plain words and says it stopped", () => {
  const offline = buildPauseText({ rule: rule(), status: "no_connection" });
  assertMatch(offline, /وقفت مراقبة/);
  assertMatch(offline, /مش موصول/);
  assertMatch(offline, /شغّلها تاني/);
  const broken = buildPauseText({ rule: rule(), status: "failed", note: "tool_did_not_confirm_success" });
  assertMatch(broken, /ما قدرتش/);
  assertMatch(broken, /tool_did_not_confirm_success/);
});

Deno.test("mail watch: the query asks for what came after the cursor, not the whole mailbox", () => {
  assertEquals(gmailQueryFor(1797120000), "in:inbox after:1797120000");
  assertEquals(gmailQueryFor(null), "in:inbox newer_than:1d");
});

Deno.test("mail watch: the answer's shape is recorded with no message content in it", async () => {
  const { shapeOf } = await import("./mail_watch.ts");
  const shape = shapeOf({ response_data: { data: { messages: [{ messageId: "secret-id", subject: "موضوع سري" }] } } });
  assertEquals(shape.includes("response_data.data.messages[1]"), true);
  assertEquals(shape.some((path) => path.includes("secret-id") || path.includes("موضوع")), false);
  assertEquals(shape.some((path) => path.endsWith("messages[0].messageId:string")), true);
  assertEquals(shapeOf({ messages: [] }).includes("messages[]"), true);
});

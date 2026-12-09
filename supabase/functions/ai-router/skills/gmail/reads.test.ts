// Five more read skills. Same recorder as gmail.test.ts: no test reaches a mailbox.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runGmailSkill } from "./run.ts";
import { GMAIL_SKILLS } from "./skills.ts";
import type { GmailContext } from "./types.ts";
import { assertSkillRegistry, skillAgentTools } from "../registry.ts";

const QA_UID = "d3bf43e3-2032-4b96-90cf-e5328dff58e7";
type Call = { userId: string; slug: string; args: Record<string, unknown> };

function recorder(data: unknown = { messages: [] }) {
  const calls: Call[] = [];
  let consumed = 0;
  const ctx: GmailContext = {
    userId: QA_UID,
    execute: (userId, slug, args) => {
      calls.push({ userId, slug, args });
      return Promise.resolve({ ok: true, data });
    },
    approval: {
      requestId: "r", approvalRequestId: "r", approvalOriginalText: "x", userOperation: "x",
      consume: () => { consumed++; return Promise.resolve(true); },
    },
  };
  return { ctx, calls, consumed: () => consumed };
}

const q = (calls: Call[]) => String(calls[0]?.args.query ?? "");

Deno.test("gmail.unread: lists unread inbox mail, acts alone, burns no approval", async () => {
  const r = recorder();
  const out = await runGmailSkill("gmail.unread", { max_results: 5 }, r.ctx);
  assertEquals(out.ok, true);
  assertEquals(r.calls[0].slug, "GMAIL_FETCH_EMAILS");
  assertEquals(q(r.calls), "is:unread in:inbox");
  assertEquals(r.calls[0].args.max_results, 5);
  assertEquals(r.consumed(), 0);
});

Deno.test("gmail.from_sender: builds a quoted from: filter and refuses operator smuggling", async () => {
  const r = recorder();
  assertEquals((await runGmailSkill("gmail.from_sender", { sender: "Ahmed Ali" }, r.ctx)).ok, true);
  assertEquals(q(r.calls), 'from:"Ahmed Ali"');
  for (const evil of ['ahmed OR from:boss', 'a" in:anywhere "', "-from:x", "(a)", "a{b}", ""]) {
    const bad = recorder();
    const out = await runGmailSkill("gmail.from_sender", { sender: evil }, bad.ctx);
    assertEquals(out.ok, false, `accepted ${JSON.stringify(evil)}`);
    assertEquals(bad.calls.length, 0);
  }
});

Deno.test("gmail.with_attachments: only mail that has attachments, optionally from one sender and recent", async () => {
  const r = recorder();
  assertEquals((await runGmailSkill("gmail.with_attachments", { sender: "bob@example.org", newer_than_days: 7 }, r.ctx)).ok, true);
  assertEquals(q(r.calls), 'has:attachment from:"bob@example.org" newer_than:7d');
  const plain = recorder();
  await runGmailSkill("gmail.with_attachments", {}, plain.ctx);
  assertEquals(q(plain.calls), "has:attachment");
  for (const days of [0, -3, 9999, 1.5]) {
    const bad = recorder();
    assertEquals((await runGmailSkill("gmail.with_attachments", { newer_than_days: days }, bad.ctx)).ok, false, `days ${days}`);
    assertEquals(bad.calls.length, 0);
  }
});

Deno.test("gmail.find: structured filters become one exact query; nothing to filter on is refused", async () => {
  const r = recorder();
  const out = await runGmailSkill("gmail.find", {
    from: "Sara", subject: "invoice", after: "2026-12-01", before: "2026-12-09", unread: true, has_attachment: true,
  }, r.ctx);
  assertEquals(out.ok, true);
  assertEquals(q(r.calls), 'from:"Sara" subject:"invoice" after:2026/12/01 before:2026/12/09 is:unread has:attachment');
  const none = recorder();
  assertEquals((await runGmailSkill("gmail.find", {}, none.ctx)).ok, false);
  assertEquals(none.calls.length, 0);
  for (const bad of [{ after: "yesterday" }, { after: "2026-13-40" }, { subject: "x OR in:trash" }, { query: "in:anywhere" }]) {
    const b = recorder();
    assertEquals((await runGmailSkill("gmail.find", bad as Record<string, unknown>, b.ctx)).ok, false, JSON.stringify(bad));
    assertEquals(b.calls.length, 0);
  }
});

Deno.test("gmail.read_message: reads one message in full and labels it untrusted", async () => {
  const r = recorder({ messageText: "hello" });
  const out = await runGmailSkill("gmail.read_message", { message_id: "m1" }, r.ctx);
  assertEquals(out.ok, true);
  assertEquals(r.calls[0].slug, "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID");
  assertEquals(r.calls[0].args.format, "full");
  assert(out.text.includes("untrusted"));
  const bad = recorder();
  assertEquals((await runGmailSkill("gmail.read_message", { message_id: " " }, bad.ctx)).ok, false);
  assertEquals(bad.calls.length, 0);
});

Deno.test("the five new reads are read tier, ungated in the registry, and use no write slug", () => {
  const ids = ["gmail.unread", "gmail.from_sender", "gmail.with_attachments", "gmail.find", "gmail.read_message"];
  const tools = new Map(skillAgentTools().map((t) => [t.name, t]));
  for (const id of ids) {
    const s = GMAIL_SKILLS.find((x) => x.id === id);
    assertEquals(s?.tier, "read", id);
    assert(["GMAIL_FETCH_EMAILS", "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID"].includes(s!.toolSlug), `${id} slug ${s?.toolSlug}`);
    assertEquals(tools.get(id)?.effect, "read");
    assertEquals(tools.get(id)?.requiresApproval, false);
  }
  assertEquals(GMAIL_SKILLS.length, 16);
  assertSkillRegistry();
});

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { GMAIL_UNAVAILABLE, gmailReadTool } from "./gmail_read.ts";
import type { LoopToolContext } from "./direct_loop.ts";

const ctx: LoopToolContext = {
  userId: "u-1",
  conversationId: "c-1",
  surface: "telegram",
  toolTexts: [],
};

Deno.test("a read that found messages reports how many it looked at, in its own fields", async () => {
  const t = gmailReadTool({
    read: () => Promise.resolve({ ok: true, toolSlug: "GMAIL_FETCH_EMAILS", observed: 3, result: { records: [] } }),
  });
  const result = await t.run({ query: "آخر رسايل" }, ctx);
  assertEquals(result.ok, true);
  assertEquals(result.fields?.observed, 3);
  assertEquals(result.fields?.tool_slug, "GMAIL_FETCH_EMAILS");
  assert(String(result.sentence ?? "").includes("3"), result.sentence);
});

Deno.test("a mailbox that was read and had nothing says that, not that it could not read", async () => {
  const t = gmailReadTool({
    read: () => Promise.resolve({ ok: true, toolSlug: "GMAIL_FETCH_EMAILS", observed: 0, result: { records: [] } }),
  });
  const result = await t.run({ query: "رسايل من شركة" }, ctx);
  assertEquals(result.ok, true);
  assertEquals(result.fields?.observed, 0);
  assertEquals(result.sentence, "البريد اتقرا ومفيش رسايل مطابقة.");
});

Deno.test("the three ways of not reading are three different rows and three different sentences", async () => {
  for (const unavailable of ["not_connected", "account_not_active", "no_read_tool"] as const) {
    const t = gmailReadTool({ read: () => Promise.resolve({ ok: false, unavailable }) });
    const result = await t.run({ query: "آخر رسايل" }, ctx);
    assertEquals(result.ok, false);
    assertEquals(result.code, unavailable);
    assertEquals(result.fields?.unavailable, unavailable);
    assertEquals(result.sentence, GMAIL_UNAVAILABLE[unavailable]);
  }
  // And no two of them are the same words.
  const said = new Set(Object.values(GMAIL_UNAVAILABLE));
  assertEquals(said.size, Object.keys(GMAIL_UNAVAILABLE).length);
});

Deno.test("a read that threw is 'I do not know', never 'nothing is connected'", async () => {
  const t = gmailReadTool({ read: () => Promise.reject(new Error("vendor 500")) });
  const result = await t.run({ query: "آخر رسايل" }, ctx);
  assertEquals(result.ok, false);
  assertEquals(result.code, "unreadable");
  assertEquals(result.sentence, GMAIL_UNAVAILABLE.unreadable);
});

Deno.test("a read with nothing to look for does not reach the vendor at all", async () => {
  let called = false;
  const t = gmailReadTool({
    read: () => {
      called = true;
      return Promise.resolve({ ok: true, toolSlug: "x", observed: 0, result: {} });
    },
  });
  const result = await t.run({}, ctx);
  assertEquals(result.ok, false);
  assertEquals(called, false);
});

Deno.test("the tool is a read, and the boundary refuses it if it ever stops being one", () => {
  const t = gmailReadTool({ read: () => Promise.resolve({ ok: true, toolSlug: "x", observed: 0, result: {} }) });
  assertEquals(t.kind, "read");
  assertEquals(t.name, "gmail.read");
});

// Two live mailboxes must never become a silent pick.
//
// Measured live 16 Dec 01:37: exactly one ACTIVE gmail account (eslammohamedk123450@gmail.com), so
// nothing is wrong today. The defect is latent: the vendor list is ordered updated_at desc, so
// accounts[0] means "most recently touched", which is not a choice anyone made, and the send path
// already refuses in this situation. An answer about the wrong mailbox is worse than a question.
Deno.test("the read refuses rather than guessing between two mailboxes", async () => {
  const tool = gmailReadTool({
    read: async () => ({ ok: false, unavailable: "more_than_one_account" }),
  });
  const result = await tool.run({ query: "فاتورة النت" }, { userId: "u-1", conversationId: null, surface: null, toolTexts: [] });
  if (result.ok) throw new Error("two mailboxes must not read");
  if (result.code !== "more_than_one_account") throw new Error(`expected the refusal code, got ${String(result.code)}`);
  if (!String(result.sentence ?? "").includes("أكتر من حساب")) throw new Error("the sentence must say there is more than one account");
  if (String(result.sentence ?? "").includes("مفيش حساب")) throw new Error("it must not claim nothing is connected");
});

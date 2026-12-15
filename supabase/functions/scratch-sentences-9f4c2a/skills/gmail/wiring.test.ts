// The family running through the real registry and the real Composio executor path.
// Only two things are faked: the network (fetch) and the database client. Nothing reaches Gmail.
import { assert, assertEquals, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { assertSkillRegistry, getSkill, skillAgentTools, SKILLS } from "../registry.ts";
import { runSkill } from "../runner.ts";
import type { SkillContext } from "../types.ts";

const QA_UID = "d3bf43e3-2032-4b96-90cf-e5328dff58e7";
const REQ = "7b0f6b0e-6a0f-4a52-9a3a-0c6a3a7e1f11";

interface Net { url: string; body: Record<string, unknown> | null }

function fakeWorld(accounts: Array<Record<string, unknown>> = [{ id: "ca_1", status: "ACTIVE" }], executeData: unknown = { id: "d1" }) {
  const net: Net[] = [];
  const rpcs: Array<{ name: string; args: unknown }> = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((input: Request | URL | string, init?: RequestInit) => {
    const url = String(input);
    net.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
    const payload = url.includes("/connected_accounts") ? { items: accounts } : { successful: true, data: executeData };
    return Promise.resolve(new Response(JSON.stringify(payload), { status: 200 }));
  }) as typeof fetch;
  let consumed = false;
  const supabase = {
    rpc: (name: string, args: unknown) => {
      rpcs.push({ name, args });
      if (name === "suly_service_get_composio_api_key") return Promise.resolve({ data: "ck_test", error: null });
      if (name === "suly_consume_connector_approval") {
        const ok = !consumed;
        consumed = true;
        return Promise.resolve({ data: ok, error: null });
      }
      return Promise.resolve({ data: null, error: { message: "unexpected rpc" } });
    },
  };
  return { net, rpcs, supabase, restore: () => { globalThis.fetch = realFetch; }, executed: () => net.filter((n) => n.url.includes("/tools/execute/")) };
}

function ctxFor(world: ReturnType<typeof fakeWorld>, op?: string, bound = true): SkillContext {
  return {
    supabase: world.supabase,
    userId: QA_UID,
    approval: op
      ? {
        requestId: REQ,
        approvalRequestId: bound ? REQ : "00000000-0000-4000-8000-000000000000",
        approvalOriginalText: op,
        userOperation: op,
        consume: async () => {
          const r = await world.supabase.rpc("suly_consume_connector_approval", { p_request_id: REQ, p_user_id: QA_UID });
          return r.error === null && r.data === true;
        },
      }
      : undefined,
  };
}

Deno.test("registry: a write skill loads only when it is approval-gated", () => {
  const base = SKILLS.find((s) => s.id === "document.word")!;
  const bad = { ...base, id: "x.write_ungated", effect: "write" as const, requiresApproval: false };
  SKILLS.push(bad);
  try {
    assertThrows(() => assertSkillRegistry(), Error, "approval-gated");
  } finally { SKILLS.pop(); }
  const ok = { ...base, id: "x.write_gated", effect: "write" as const, requiresApproval: true };
  SKILLS.push(ok);
  try { assertSkillRegistry(); } finally { SKILLS.pop(); }
  assertEquals(SKILLS.filter((s) => s.family === "gmail" && s.effect === "write").every((s) => s.requiresApproval === true), true);
  assertEquals(SKILLS.filter((s) => s.family === "gmail" && s.effect === "read").every((s) => !s.requiresApproval), true);
});

Deno.test("registry: the planner sees every Gmail write as approval-gated and reads as not", () => {
  const tools = new Map(skillAgentTools().map((t) => [t.name, t]));
  for (const id of ["gmail.search", "gmail.read_thread", "gmail.list_attachments", "gmail.download_attachment"]) {
    assertEquals(tools.get(id)?.requiresApproval, false, id);
    assertEquals(tools.get(id)?.effect, "read", id);
  }
  for (const id of ["gmail.create_draft", "gmail.reply_in_thread", "gmail.forward_as_draft", "gmail.send_message", "gmail.label_message", "gmail.mark_read", "gmail.mark_unread"]) {
    assertEquals(tools.get(id)?.requiresApproval, true, id);
    assertEquals(tools.get(id)?.effect, "write", id);
  }
  assertEquals(getSkill("gmail.search")?.effect, "read");
});

Deno.test("executor: a draft is created through Composio for the signed-in user and nothing is sent", async () => {
  const w = fakeWorld();
  try {
    const out = await runSkill("gmail.create_draft", { to: ["sara@example.org"], subject: "Hi", body: "Hello" }, ctxFor(w));
    assertEquals(out.ok, true);
    const exec = w.executed();
    assertEquals(exec.length, 1);
    assert(exec[0].url.endsWith("/tools/execute/GMAIL_CREATE_EMAIL_DRAFT"));
    assertEquals(exec[0].body?.user_id, QA_UID);
    assertEquals(exec[0].body?.connected_account_id, "ca_1");
    assertEquals((exec[0].body?.arguments as Record<string, unknown>).recipient_email, "sara@example.org");
    assert(!w.net.some((n) => /SEND/.test(n.url)));
    assert(!w.rpcs.some((r) => r.name === "suly_consume_connector_approval"), "a draft must not burn an approval");
  } finally { w.restore(); }
});

Deno.test("executor: a send with no approval bound to the request is refused before any network call", async () => {
  const w = fakeWorld();
  try {
    const none = await runSkill("gmail.send_message", { draft_id: "d1" }, ctxFor(w));
    assertEquals(none.ok, false);
    const unbound = await runSkill("gmail.send_message", { draft_id: "d1" }, ctxFor(w, "send d1", false));
    assertEquals(unbound.ok, false);
    assertEquals(w.net.length, 0);
    assertEquals(w.rpcs.filter((r) => r.name === "suly_consume_connector_approval").length, 0);
  } finally { w.restore(); }
});

Deno.test("executor: a bound approval is consumed once, then exactly one send goes out", async () => {
  const w = fakeWorld([{ id: "ca_1", status: "ACTIVE" }], { id: "sent1" });
  try {
    const c = ctxFor(w, "send d1");
    const first = await runSkill("gmail.send_message", { draft_id: "d1" }, c);
    assertEquals(first.ok, true);
    assert(w.executed()[0].url.endsWith("/tools/execute/GMAIL_SEND_DRAFT"));
    const consume = w.rpcs.find((r) => r.name === "suly_consume_connector_approval");
    assertEquals(consume?.args, { p_request_id: REQ, p_user_id: QA_UID });
    const again = await runSkill("gmail.send_message", { draft_id: "d1" }, c);
    assertEquals(again.ok, false);
    assertEquals(w.executed().length, 1);
  } finally { w.restore(); }
});

Deno.test("executor: no Gmail connection, or two of them, means no call is made", async () => {
  const none = fakeWorld([]);
  try {
    const out = await runSkill("gmail.search", { query: "is:unread" }, ctxFor(none));
    assertEquals(out.ok, false);
    assertEquals(none.executed().length, 0);
  } finally { none.restore(); }
  const two = fakeWorld([{ id: "a", status: "ACTIVE" }, { id: "b", status: "ACTIVE" }]);
  try {
    const out = await runSkill("gmail.search", { query: "is:unread" }, ctxFor(two));
    assertEquals(out.ok, false);
    assertEquals(two.executed().length, 0);
  } finally { two.restore(); }
});

Deno.test("gmail.label_message: needs approval, then adds exactly the labels asked", async () => {
  const w = fakeWorld();
  try {
    const refused = await runSkill("gmail.label_message", { message_id: "m1", add_label_ids: ["STARRED"] }, ctxFor(w));
    assertEquals(refused.ok, false);
    assertEquals(w.net.length, 0);
    const out = await runSkill("gmail.label_message", { message_id: "m1", add_label_ids: ["STARRED"], remove_label_ids: ["INBOX"] }, ctxFor(w, "star m1"));
    assertEquals(out.ok, true);
    const a = w.executed()[0];
    assert(a.url.endsWith("/tools/execute/GMAIL_ADD_LABEL_TO_EMAIL"));
    assertEquals((a.body?.arguments as Record<string, unknown>).add_label_ids, ["STARRED"]);
    assertEquals((a.body?.arguments as Record<string, unknown>).remove_label_ids, ["INBOX"]);
    const none = await runSkill("gmail.label_message", { message_id: "m1" }, ctxFor(fakeWorld(), "x"));
    assertEquals(none.ok, false);
  } finally { w.restore(); }
});

Deno.test("gmail.mark_read and gmail.mark_unread: flip only the UNREAD label, after approval", async () => {
  const w = fakeWorld();
  try {
    assertEquals((await runSkill("gmail.mark_read", { message_id: "m1" }, ctxFor(w))).ok, false);
    assertEquals(w.net.length, 0);
    const read = await runSkill("gmail.mark_read", { message_id: "m1" }, ctxFor(w, "mark m1 read"));
    assertEquals(read.ok, true);
    const ra = w.executed()[0].body?.arguments as Record<string, unknown>;
    assertEquals(ra.remove_label_ids, ["UNREAD"]);
    assertEquals(ra.add_label_ids ?? [], []);
    const w2 = fakeWorld();
    const unread = await runSkill("gmail.mark_unread", { message_id: "m1" }, ctxFor(w2, "mark m1 unread"));
    assertEquals(unread.ok, true);
    const ua = w2.executed()[0].body?.arguments as Record<string, unknown>;
    assertEquals(ua.add_label_ids, ["UNREAD"]);
    assertEquals(ua.remove_label_ids ?? [], []);
    w2.restore();
  } finally { w.restore(); }
});

Deno.test("gmail.forward_as_draft: reads the message, saves a Fwd draft, never sends", async () => {
  const w = fakeWorld([{ id: "ca_1", status: "ACTIVE" }], {
    messageText: "Please see the quote.", sender: "boss@example.org", subject: "Quote", messageTimestamp: "2026-12-08T10:00:00Z",
  });
  try {
    const out = await runSkill("gmail.forward_as_draft", { message_id: "m1", to: ["sara@example.org"], note: "FYI" }, ctxFor(w));
    assertEquals(out.ok, true);
    assertEquals((out.data as { needsUser?: string })?.needsUser, "approve_draft");
    const urls = w.executed().map((n) => n.url.split("/").pop());
    assertEquals(urls, ["GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID", "GMAIL_CREATE_EMAIL_DRAFT"]);
    const draft = w.executed()[1].body?.arguments as Record<string, unknown>;
    assertEquals(draft.subject, "Fwd: Quote");
    assert(String(draft.body).includes("Please see the quote.") && String(draft.body).startsWith("FYI"));
    assertEquals(draft.recipient_email, "sara@example.org");
    assert(!w.net.some((n) => /SEND/.test(n.url)));
    const empty = fakeWorld([{ id: "ca_1", status: "ACTIVE" }], {});
    const bad = await runSkill("gmail.forward_as_draft", { message_id: "m1", to: ["sara@example.org"] }, ctxFor(empty));
    assertEquals(bad.ok, false);
    assertEquals(empty.executed().length, 1, "no draft when the original text could not be read");
    empty.restore();
  } finally { w.restore(); }
});

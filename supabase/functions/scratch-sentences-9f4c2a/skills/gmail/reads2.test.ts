// Four more reads, and the exact-name allowlist every skill's slug must be on.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runGmailSkill } from "./run.ts";
import { GMAIL_READ_SLUGS, GMAIL_SKILLS, GMAIL_WRITE_SLUGS } from "./skills.ts";
import type { GmailContext } from "./types.ts";

const QA_UID = "d3bf43e3-2032-4b96-90cf-e5328dff58e7";
type Call = { userId: string; slug: string; args: Record<string, unknown> };

function recorder(data: unknown = {}) {
  const calls: Call[] = [];
  const ctx: GmailContext = {
    userId: QA_UID,
    execute: (userId, slug, args) => { calls.push({ userId, slug, args }); return Promise.resolve({ ok: true, data }); },
  };
  return { ctx, calls };
}

Deno.test("gmail.list_labels: lists label names and ids, takes no input, never passes a user id", async () => {
  const r = recorder({ labels: [{ id: "Label_1", name: "Bills" }] });
  const out = await runGmailSkill("gmail.list_labels", {}, r.ctx);
  assertEquals(out.ok, true);
  assertEquals(r.calls[0].slug, "GMAIL_LIST_LABELS");
  assertEquals(r.calls[0].userId, QA_UID);
  assertEquals(Object.keys(r.calls[0].args), []);
  assert(out.text.includes("Label_1") && out.text.includes("Bills"));
  const bad = recorder();
  assertEquals((await runGmailSkill("gmail.list_labels", { user_id: "someone@else.org" }, bad.ctx)).ok, false);
  assertEquals(bad.calls.length, 0);
});

Deno.test("gmail.list_threads: lists conversations, bounded to the inbox unless filtered, no raw query", async () => {
  const r = recorder({ threads: [] });
  assertEquals((await runGmailSkill("gmail.list_threads", {}, r.ctx)).ok, true);
  assertEquals(r.calls[0].slug, "GMAIL_LIST_THREADS");
  assertEquals(r.calls[0].args.query, "in:inbox");
  assertEquals(r.calls[0].args.max_results, 10);
  const f = recorder();
  await runGmailSkill("gmail.list_threads", { from: "Sara", unread: true, max_results: 999 }, f.ctx);
  assertEquals(f.calls[0].args.query, 'from:"Sara" is:unread');
  assertEquals(f.calls[0].args.max_results, 25);
  assert(!("user_id" in f.calls[0].args));
  for (const bad of [{ from: "a OR in:trash" }, { query: "label:spam" }, { user_id: "x" }]) {
    const b = recorder();
    assertEquals((await runGmailSkill("gmail.list_threads", bad as Record<string, unknown>, b.ctx)).ok, false, JSON.stringify(bad));
    assertEquals(b.calls.length, 0);
  }
});

Deno.test("gmail.get_draft: shows one draft in full so the user can see what a send would deliver", async () => {
  const r = recorder({ message: { subject: "Hi" } });
  const out = await runGmailSkill("gmail.get_draft", { draft_id: "d1" }, r.ctx);
  assertEquals(out.ok, true);
  assertEquals(r.calls[0].slug, "GMAIL_GET_DRAFT");
  assertEquals(r.calls[0].args.draft_id, "d1");
  assertEquals(r.calls[0].args.format, "full");
  const bad = recorder();
  assertEquals((await runGmailSkill("gmail.get_draft", { draft_id: "" }, bad.ctx)).ok, false);
  assertEquals(bad.calls.length, 0);
});

Deno.test("gmail.list_drafts: lists the user's own drafts, capped", async () => {
  const r = recorder({ drafts: [] });
  const out = await runGmailSkill("gmail.list_drafts", { max_results: 500 }, r.ctx);
  assertEquals(out.ok, true);
  assertEquals(r.calls[0].slug, "GMAIL_LIST_DRAFTS");
  assertEquals(r.calls[0].args.max_results, 25);
  assert(!("user_id" in r.calls[0].args));
});

Deno.test("allowlist: every skill's slug is on the exact-name list for its tier, and the lists hold nothing else", () => {
  const used = (tiers: string[]) => new Set(GMAIL_SKILLS.filter((s) => tiers.includes(s.tier)).map((s) => s.toolSlug));
  for (const s of GMAIL_SKILLS) {
    const list = s.tier === "read" ? GMAIL_READ_SLUGS : GMAIL_WRITE_SLUGS;
    assert(list.has(s.toolSlug), `${s.id} uses ${s.toolSlug}, which is not on the ${s.tier === "read" ? "read" : "write"} list`);
  }
  // Internal call made by forward_as_draft.
  const readsUsed = used(["read"]); readsUsed.add("GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID");
  assertEquals([...GMAIL_READ_SLUGS].sort(), [...readsUsed].sort());
  assertEquals([...GMAIL_WRITE_SLUGS].sort(), [...used(["draft", "modify", "send"])].sort());
  for (const slug of GMAIL_READ_SLUGS) assert(!GMAIL_WRITE_SLUGS.has(slug), `${slug} is on both lists`);
  for (const slug of ["GMAIL_LIST_LABELS", "GMAIL_LIST_THREADS", "GMAIL_GET_DRAFT", "GMAIL_LIST_DRAFTS"]) assert(GMAIL_READ_SLUGS.has(slug), slug);
  assertEquals(GMAIL_SKILLS.length, 20);
});

Deno.test("allowlist: the runner refuses a skill whose slug is off the list", async () => {
  const skill = GMAIL_SKILLS.find((s) => s.id === "gmail.list_labels")!;
  const original = skill.toolSlug;
  skill.toolSlug = "GMAIL_LIST_SOMETHING_NEW";
  try {
    const r = recorder();
    const out = await runGmailSkill("gmail.list_labels", {}, r.ctx);
    assertEquals(out.ok, false);
    assertEquals(out.refused, "slug_not_allowlisted");
    assertEquals(r.calls.length, 0);
  } finally { skill.toolSlug = original; }
});

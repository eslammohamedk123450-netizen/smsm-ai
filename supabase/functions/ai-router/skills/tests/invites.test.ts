// Invite and earn, proven against a stub database.
//
// What matters here: the link he reads in the chat is the link the site hands out,
// the number left is the number on his row, and no skill promises a reward that is
// not enabled. Nothing in this family invites anybody - that is his own act, and the
// planner is told so - so what these tests prove is that the answers are his row's
// answers and not a guess.
import assert from "node:assert/strict";
import { runSkill } from "../runner.ts";
import { inviteJoinsText, inviteLinkText, INVITE_SKILLS } from "../families/invites.ts";
import type { SkillContext } from "../types.ts";

const userId = "00000000-0000-4000-8000-000000000001";

interface Call {
  name: string;
  args: Record<string, unknown>;
}

function stubClient(handler: (name: string, args: Record<string, unknown>) => unknown) {
  const calls: Call[] = [];
  const client = {
    rpc: (name: string, args?: Record<string, unknown>) => {
      calls.push({ name, args: args ?? {} });
      try {
        return Promise.resolve({ data: handler(name, args ?? {}), error: null });
      } catch (error) {
        return Promise.resolve({ data: null, error: { message: (error as Error).message } });
      }
    },
  };
  return { client, calls };
}

function ctxFor(client: unknown): SkillContext {
  return { supabase: client as never, userId };
}

Deno.test("invites.link: the link he reads is the site's own address and the allowance is his row", async () => {
  const { client, calls } = stubClient(() => ({
    code: "AB12CD",
    invites_left: 7,
    granted_total: 10,
    accepted_total: 3,
    unseen_total: 1,
    recent_joins: "مريم، أحمد",
    reward_enabled: false,
  }));
  const result = await runSkill("invites.link", {}, ctxFor(client));
  assert.equal(result.ok, true, result.text);
  assert.equal(calls[0].name, "suly_invite_context_for");
  assert.equal(calls[0].args.p_user_id, userId, "the row read is his own");
  assert.match(result.text, /https:\/\/solina\.suly\.cloud\/\?invite=AB12CD/);
  assert.match(result.text, /فاضل 7 دعوة من 10/);
  assert.match(result.text, /دخل من لينكه 3/);
  assert.match(result.text, /مريم، أحمد/);
  assert.match(result.text, /مفيش مكافأة متفعّلة/, "no reward is promised while none is enabled");
  assert.doesNotMatch(result.text, /هتكسب/, "the answer must not promise an earning");
});

Deno.test("invites.link: with no invites left he is told plainly instead of being given a dead link", async () => {
  const { client } = stubClient(() => ({ code: null, invites_left: 0, granted_total: 0, accepted_total: 0, recent_joins: "" }));
  const result = await runSkill("invites.link", {}, ctxFor(client));
  assert.equal(result.ok, true, result.text);
  assert.match(result.text, /مفيش عنده دعوات فاضلة/);
  assert.doesNotMatch(result.text, /invite=/, "no link is printed when there is none");
});

Deno.test("invites.link: a row that cannot be read is a refusal, never an empty link", async () => {
  const { client } = stubClient(() => {
    throw new Error("boom");
  });
  const result = await runSkill("invites.link", {}, ctxFor(client));
  assert.equal(result.ok, false);
  assert.equal(result.refused, "invites_unavailable");
  assert.equal(result.text.includes("invite="), false);
});

Deno.test("invites.joined: who came in through his link, newest first, with the unseen marked", async () => {
  const { client, calls } = stubClient(() => [
    { joined_name: "مريم", joined_email: null, joined_at: "2026-12-13T20:00:00Z", seen_at: null },
    { joined_name: null, joined_email: "x@example.com", joined_at: "2026-12-12T09:00:00Z", seen_at: "2026-12-12T10:00:00Z" },
  ]);
  const result = await runSkill("invites.joined", {}, ctxFor(client));
  assert.equal(result.ok, true, result.text);
  assert.equal(calls[0].name, "suly_invite_joins_for");
  assert.match(result.text, /دخل من لينكه 2 واحد/);
  assert.match(result.text, /1\. مريم/);
  assert.match(result.text, /لسه ما شافهوش/);
  assert.match(result.text, /x@example\.com/, "a joiner with no name is named by the account, not invented");
});

Deno.test("invites.joined: nobody joined yet is said in one line, not an empty list", async () => {
  const { client } = stubClient(() => []);
  const result = await runSkill("invites.joined", {}, ctxFor(client));
  assert.equal(result.ok, true);
  assert.equal(result.text, "محدش دخل من لينكه لسه.");
});

Deno.test("invites.link: the family is two reads and no write, because inviting is his own act", () => {
  assert.equal(INVITE_SKILLS.length, 2);
  for (const skill of INVITE_SKILLS) {
    assert.equal(skill.effect, "read", `${skill.id} must not write`);
    assert.equal(skill.requiresApproval, undefined, `${skill.id} has nothing to approve`);
    assert.deepEqual(skill.required, []);
  }
  assert.equal(inviteLinkText(null), "مقدرتش أقرأ دعواته دلوقتي. جرّب تاني بعد شوية.");
  assert.equal(inviteJoinsText([]), "محدش دخل من لينكه لسه.");
});

// Mail watch rules, proven against a stub database: the words he uses, the refusal when a rule
// cannot be honoured, and the promise that nothing in a chat turn touches his mailbox.
import assert from "node:assert/strict";
import { runSkill } from "../runner.ts";
import { getSkill, skillAgentTools } from "../registry.ts";
import { MAIL_SKILLS, findRule, ruleLines, ruleWord, type MailClient } from "../families/mail.ts";
import type { SkillContext } from "../types.ts";

const userId = "00000000-0000-0000-0000-000000000001";

function stubClient(handler: (name: string, args: Record<string, unknown>) => unknown) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const client: MailClient = {
    rpc: (name, args) => {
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

function ctxFor(client: MailClient): SkillContext {
  return { supabase: client as never, userId };
}

const RULE = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "إيميلات شركات التوظيف",
  watch_kind: "sender",
  watch_value: "jobs.example.com",
  action: "summarise",
  state: "active",
  cadence_minutes: 10,
  last_status: "ok",
  last_note: null,
  last_checked_at: "2026-12-13T09:00:00.000Z",
};

Deno.test("mail.watch: a rule with nothing to watch is refused instead of watching everything", async () => {
  const { client, calls } = stubClient(() => null);
  const result = await runSkill("mail.watch", { name: "مراقبة", watch_kind: "sender" }, ctxFor(client));
  assert.equal(result.ok, false);
  assert.match(result.text, /أراقب إيه/);
  assert.equal(calls.length, 0);
});

Deno.test("mail.watch: an unknown kind or action is refused in the person's words", async () => {
  const { client } = stubClient(() => null);
  const kind = await runSkill("mail.watch", { name: "x", watch_kind: "everything" }, ctxFor(client));
  assert.equal(kind.ok, false);
  assert.match(kind.text, /مرسل، موضوع، تصنيف/);
  const action = await runSkill("mail.watch", { name: "x", watch_kind: "any", action: "send" }, ctxFor(client));
  assert.equal(action.ok, false);
  assert.match(action.text, /أقولك/);
});

Deno.test("mail.watch: a stated rule is written for the owner with its cadence, and promises reading only", async () => {
  const { client, calls } = stubClient(() => RULE);
  const result = await runSkill(
    "mail.watch",
    { name: "إيميلات شركات التوظيف", watch_kind: "sender", watch_value: "jobs.example.com", action: "summarise", cadence_minutes: 10 },
    ctxFor(client),
  );
  assert.equal(result.ok, true, result.text);
  const write = calls.find((call) => call.name === "suly_mail_rule_create_for")!;
  assert.equal(write.args.p_user_id, userId);
  assert.equal(write.args.p_watch_kind, "sender");
  assert.equal(write.args.p_watch_value, "jobs.example.com");
  assert.equal(write.args.p_action, "summarise");
  assert.equal(write.args.p_cadence_minutes, 10);
  assert.match(result.text, /كل 10 دقيقة/);
  assert.match(result.text, /قراءة بس/);
});

Deno.test("mail.watch: a cadence under five minutes is raised, not silently honoured", async () => {
  const { client, calls } = stubClient(() => ({ ...RULE, cadence_minutes: 5 }));
  const result = await runSkill("mail.watch", { name: "سريع", watch_kind: "any", cadence_minutes: 1 }, ctxFor(client));
  assert.equal(result.ok, true, result.text);
  assert.equal(calls.find((call) => call.name === "suly_mail_rule_create_for")!.args.p_cadence_minutes, 5);
});

Deno.test("mail.rules: an empty list is told plainly", async () => {
  const { client } = stubClient(() => []);
  const result = await runSkill("mail.rules", {}, ctxFor(client));
  assert.equal(result.ok, true);
  assert.match(result.text, /مفيش قواعد مراقبة/);
});

Deno.test("mail.rules: each rule carries its state, what it watches and its last failure", async () => {
  const { client } = stubClient(() => [RULE, { ...RULE, id: "2", name: "الفاتورة", state: "paused", last_status: "no_connection" }]);
  const result = await runSkill("mail.rules", {}, ctxFor(client));
  assert.equal(result.ok, true);
  assert.match(result.text, /إيميلات شركات التوظيف — شغالة · أي إيميل من jobs\.example\.com/);
  assert.match(result.text, /الفاتورة — موقوفة/);
  assert.match(result.text, /البريد مش موصول/);
});

Deno.test("mail.watch_state: a rule is found by name and switched off without being deleted", async () => {
  const { client, calls } = stubClient((name) => {
    if (name === "suly_mail_rules_for") return [RULE];
    return { ...RULE, state: "paused" };
  });
  const result = await runSkill("mail.watch_state", { rule: "شركات التوظيف", state: "paused" }, ctxFor(client));
  assert.equal(result.ok, true, result.text);
  assert.equal(calls.find((call) => call.name === "suly_mail_rule_state_for")!.args.p_rule_id, RULE.id);
  assert.match(result.text, /اتوقفت/);
  assert.equal(calls.some((call) => call.name === "suly_mail_rule_delete_for"), false);
});

Deno.test("mail.watch_state: two rules with the same word are never guessed between", async () => {
  const { client, calls } = stubClient(() => [RULE, { ...RULE, id: "2" }]);
  const result = await runSkill("mail.watch_state", { rule: "إيميلات شركات التوظيف", state: "paused" }, ctxFor(client));
  assert.equal(result.ok, false);
  assert.match(result.text, /أكتر من قاعدة/);
  assert.equal(calls.some((call) => call.name === "suly_mail_rule_state_for"), false);
});

Deno.test("mail.watch: every mail skill is registered, reads, and asks for no approval", () => {
  const tools = skillAgentTools();
  for (const skill of MAIL_SKILLS) {
    assert.ok(getSkill(skill.id), `${skill.id} is not in the registry`);
    assert.equal(skill.effect, "read");
    assert.equal(skill.tier, "act");
    const tool = tools.find((entry) => entry.name === skill.id);
    assert.ok(tool, `${skill.id} is missing from the planner surface`);
    assert.equal(tool.requiresApproval, false);
  }
});

Deno.test("mail.rules: the rule is read back in the person's words", () => {
  assert.equal(ruleWord(RULE), "أي إيميل من jobs.example.com");
  assert.equal(ruleWord({ ...RULE, watch_kind: "any", watch_value: null }), "أي إيميل جديد");
  assert.equal(ruleWord({ ...RULE, watch_kind: "subject", watch_value: "فاتورة" }), "أي إيميل فيه «فاتورة» في الموضوع");
  assert.match(ruleLines([RULE]), /1\. إيميلات شركات التوظيف — شغالة/);
});

Deno.test("mail.watch_state: a reference that matches nothing is not found", async () => {
  const { client } = stubClient(() => [RULE]);
  const none = await findRule(client, userId, "حاجة تانية خالص");
  assert.equal(none.rule, null);
  const one = await findRule(client, userId, "التوظيف");
  assert.equal(one.rule?.id, RULE.id);
});

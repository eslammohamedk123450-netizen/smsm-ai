// The vault skills, run the way the agent loop runs them: through the registry, through
// `runSkill`, and through the tool list the planner actually receives.
//
// Nothing here touches a database. The fake client records every RPC name and argument, so a test
// can assert the exact call the skill makes, and can prove what never appears in the text handed
// back to the model.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { getSkill, SKILLS } from "../registry.ts";
import { runSkill } from "../runner.ts";
import type { SkillContext } from "../types.ts";
import { getAgentToolsFromDatabase } from "../../agent/tool_registry.ts";
import { userVaultTools } from "../../../_shared/user_vault.ts";
import { buildPlannerIntegrationPolicy } from "../../../_shared/integration_policy.ts";
import { buildSulyIdentityContext } from "../../../_shared/identity_context.ts";

const UID = "d3bf43e3-2032-4b96-90cf-e5328dff58e7";

/** A value that must never surface in anything a skill returns. */
const SECRET = "sk-live-DO-NOT-LEAK-0123456789";

interface Call { name: string; args: Record<string, unknown> }

function fakeDb(rows: Record<string, unknown> = {}) {
  const calls: Call[] = [];
  const supabase = {
    rpc: (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      if (name === "suly_service_vault_list") {
        return Promise.resolve({
          data: rows.list ?? [{
            slot_key: "openai_api_key",
            label: "مفتاح OpenAI",
            description: "عشان الوكيل يرد على الأسئلة",
            allowed_actions: ["openai.chat"],
            max_uses: 500,
            uses_count: 12,
            created_at: "2026-12-01T10:00:00Z",
            updated_at: "2026-12-01T10:00:00Z",
            last_used_at: "2026-12-09T18:30:00Z",
            has_value: true,
            // A column the table happens to hold. It must not travel into the result.
            decrypted_secret: SECRET,
          }],
          error: null,
        });
      }
      if (name === "suly_service_vault_list_grants") {
        return Promise.resolve({
          data: rows.grants ?? [{
            grant_id: "g1",
            slot_key: "openai_api_key",
            label: "مفتاح OpenAI",
            action_key: "openai.chat",
            scope: "once",
            uses_count: 1,
            uses_limit: 1,
            effective_status: "active",
            created_at: "2026-12-09T18:00:00Z",
            expires_at: null,
            last_used_at: "2026-12-09T18:30:00Z",
            revoked_at: null,
          }],
          error: null,
        });
      }
      if (name === "suly_service_vault_issue_link") {
        return Promise.resolve({
          data: [{ link_token: "cap_tok_1", link_expires_at: "2026-12-09T21:00:00Z" }],
          error: null,
        });
      }
      if (name === "suly_service_vault_request_permission") {
        return Promise.resolve({
          data: [{ request_token: "req_tok_1", request_expires_at: "2026-12-09T21:00:00Z" }],
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: { message: `unexpected rpc ${name}` } });
    },
    from: () => ({
      select: () => Promise.resolve({ data: [], error: null }),
    }),
  };
  return { calls, supabase };
}

function ctxFor(supabase: unknown): SkillContext {
  return { supabase, userId: UID };
}

const quiet = () => undefined;
Deno.env.set("SULY_PUBLIC_WEB_BASE_URL", "https://app.example.test/vault");

Deno.test("vault.list: shows scope and usage, and hands the model no value", async () => {
  const db = fakeDb();
  const result = await runSkill("vault.list", {}, ctxFor(db.supabase));
  assert(result.ok, result.text);
  assert(result.text.includes("مفتاح OpenAI"), "names the secret by its label");
  assert(result.text.includes("openai.chat"), "says what it may be used for");
  assert(result.text.includes("12 من 500"), "shows usage against the ceiling");
  assert(result.text.includes("مرة واحدة"), "shows the scope the user chose");
  assert(!result.text.includes(SECRET), "no stored value reaches the model");
  assertEquals(JSON.stringify(result).includes(SECRET), false, "not in the structured body either");
  assertEquals(db.calls.map((call) => call.name), ["suly_service_vault_list", "suly_service_vault_list_grants"]);
  assertEquals(db.calls[0].args.p_user_id, UID, "scoped to the signed-in user, not a parameter of the model's");
});

Deno.test("vault.list: an empty vault says so, and still points at the safe way to add one", async () => {
  const db = fakeDb({ list: [], grants: [] });
  const result = await runSkill("vault.list", {}, ctxFor(db.supabase));
  assert(result.ok, result.text);
  assert(result.text.includes("فاضية"));
  assert(result.text.includes("رابط"), "offers the link, not a request to type the secret in chat");
});

Deno.test("vault.list: an unapplied migration is named as that, not reported as an empty vault", async () => {
  const db = fakeDb();
  const broken = {
    rpc: () => Promise.resolve({ data: null, error: { code: "PGRST202", message: "Could not find the function public.suly_service_vault_list" } }),
  };
  const result = await runSkill("vault.list", {}, ctxFor(broken));
  assertEquals(result.ok, false);
  assertEquals(result.refused, "vault_not_provisioned");
  assert(result.text.includes("مفعّلة"), "tells the person the vault is not switched on");
  assert(!result.text.includes("فاضية"), "does not claim the vault is empty when it could not be read");
  assertEquals(db.calls.length, 0);
});

Deno.test("vault.request_secret: mints a one-use link and hands over the url", async () => {
  const db = fakeDb();
  const result = await runSkill("vault.request_secret", {
    slot_key: "OpenAI_API_Key",
    label: "مفتاح OpenAI",
    allowed_actions: ["openai.chat"],
    max_uses: 200,
    ttl_minutes: 15,
  }, ctxFor(db.supabase));
  assert(result.ok, result.text);
  const issue = db.calls.find((call) => call.name === "suly_service_vault_issue_link");
  assert(issue, "issues through the vault RPC");
  assertEquals(issue!.args.p_slot_key, "openai_api_key", "the slot key is normalized");
  assertEquals(issue!.args.p_allowed_actions, ["openai.chat"]);
  assertEquals(issue!.args.p_max_uses, 200);
  assertEquals(issue!.args.p_ttl_minutes, 15);
  assert(result.text.includes("/vault?token=cap_tok_1"), "the link is in the text");
  assert(result.text.includes("مرة واحدة"), "says it is single use");
  assert(result.text.includes("متطلبش من المستخدم يكتب القيمة"), "forbids asking for the value in chat");
  assertEquals((result.data as Record<string, unknown>).slot_key, "openai_api_key");
});

Deno.test("vault.request_secret: a bad ceiling or lifetime is refused before any link is minted", async () => {
  const db = fakeDb();
  const tooLong = await runSkill("vault.request_secret", {
    slot_key: "openai_api_key",
    label: "مفتاح",
    allowed_actions: ["openai.chat"],
    ttl_minutes: 5000,
  }, ctxFor(db.supabase));
  assertEquals(tooLong.ok, false);
  assertEquals(tooLong.refused, "vault_invalid_input", "a bad lifetime is the input's fault, and says so");
  assert(tooLong.text.includes("مش مظبوطة"));
  assert(!tooLong.text.includes("مش راضية ترد"), "not reported as the vault being down");
  assertEquals(db.calls.filter((call) => call.name === "suly_service_vault_issue_link").length, 0, "no link was created");

  const noActions = await runSkill("vault.request_secret", {
    slot_key: "openai_api_key",
    label: "مفتاح",
    allowed_actions: [],
  }, ctxFor(db.supabase));
  assertEquals(noActions.ok, false, "a secret with no permitted use is not a thing to store");
});

Deno.test("vault.request_permission: asks, and leaves the answer to the user", async () => {
  const db = fakeDb();
  const result = await runSkill("vault.request_permission", {
    slot_key: "openai_api_key",
    action_key: "openai.chat",
    reason: "عشان أجاوب على سؤالك عن التقرير",
  }, ctxFor(db.supabase));
  assert(result.ok, result.text);
  const ask = db.calls.find((call) => call.name === "suly_service_vault_request_permission");
  assert(ask);
  assertEquals(ask!.args.p_action_key, "openai.chat");
  assertEquals(ask!.args.p_reason, "عشان أجاوب على سؤالك عن التقرير");
  assert(result.text.includes("/vault-permission?token=req_tok_1"));
  assert(result.text.includes("مرة واحدة") && result.text.includes("دائمًا") && result.text.includes("رفض"), "offers the three answers");
  assert(result.text.includes("متستخدمش السر قبل ما يوافق"), "does not treat the request as consent");
  assertEquals(JSON.stringify(result).includes(SECRET), false);
});

Deno.test("vault.list and vault.request_secret: the planner reaches them the way the loop calls them", async () => {
  const db = fakeDb();
  const tools = await getAgentToolsFromDatabase(db.supabase);
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  for (const id of ["vault.list", "vault.request_secret", "vault.request_permission"]) {
    const tool = byName.get(id);
    assert(tool, `${id} is offered to the planner`);
    // The link request is the one that carries a capability, so it is the one that stops for a
    // confirmation; listing and asking for a permission change nothing outside the vault.
    const linkRequest = id === "vault.request_secret";
    assertEquals(tool!.effect, linkRequest ? "write" : "read", `${id} carries the right effect`);
    assertEquals(tool!.requiresApproval, linkRequest, `${id} carries the right approval envelope`);
    assert(tool!.description.length >= 20);
  }
  assertEquals(getSkill("vault.request_secret")?.family, "vault");
  assert(SKILLS.some((skill) => skill.id === "vault.list"), "registered in the gate");

  // The exact shape the loop passes: the tool's own schema keys, through runSkill.
  const tool = byName.get("vault.request_secret")!;
  const input: Record<string, unknown> = {
    slot_key: "openai_api_key",
    label: "مفتاح OpenAI",
    allowed_actions: ["openai.chat"],
  };
  const properties = (tool.inputSchema?.properties ?? {}) as Record<string, unknown>;
  for (const key of Object.keys(input)) {
    assert(key in properties, `${key} is declared on the tool`);
  }
  const result = await runSkill(tool.name, input, ctxFor(db.supabase));
  assert(result.ok, result.text);
  assert(result.text.includes("/vault?token="));
});

Deno.test("vault.list: no skill in the family takes a stored value as input", () => {
  const family = SKILLS.filter((skill) => skill.family === "vault");
  assertEquals(family.length, 3);
  for (const skill of family) {
    assertEquals(skill.effect, skill.id === "vault.request_secret" ? "write" : "read");
    const props = Object.keys((skill as { props?: Record<string, unknown> }).props ?? {});
    assert(!props.some((key) => /value|secret_value|plaintext/i.test(key)), `${skill.id} takes no value as input`);
  }
  quiet();
});

Deno.test("vault.list: the schema the planner sees is the module's own, and has not drifted", () => {
  const declared = new Map(userVaultTools.map((tool) => [tool.name, tool]));
  for (const id of ["vault.list", "vault.request_secret", "vault.request_permission"]) {
    const tool = declared.get(id);
    assert(tool, `${id} is declared by the vault module`);
    const skill = SKILLS.find((item) => item.id === id);
    assert(skill, `${id} is registered`);
    const declaredSchema = tool.inputSchema as { properties?: Record<string, unknown>; required?: string[] };
    const skillProps = Object.keys((skill as { props?: Record<string, unknown> }).props ?? {}).sort();
    assertEquals(skillProps, Object.keys(declaredSchema.properties ?? {}).sort(), `${id} takes the same inputs`);
    assertEquals([...(skill.required ?? [])].sort(), [...(declaredSchema.required ?? [])].sort(), `${id} requires the same inputs`);
    assertEquals(skill.effect, tool.effect, `${id} carries the module's effect`);
  }
});

Deno.test("vault.request_secret: a request that needs a secret goes down the link path, not a request to type it", async () => {
  // The planner decides with this text in front of it, so the instruction and the tool surface
  // have to agree: the rules forbid asking for a value, and no vault tool accepts one.
  const planner = buildPlannerIntegrationPolicy();
  assert(planner.includes("Never ask a person to type a secret in a chat"));
  assert(planner.includes("vault.request_secret"), "the rule names the tool that produces the link");
  assert(buildSulyIdentityContext(true).systemPrompt.includes("ما تطلبش من حد يكتب سر في المحادثة"));

  const family = SKILLS.filter((skill) => skill.family === "vault");
  for (const skill of family) {
    const props = (skill as { props?: Record<string, unknown> }).props ?? {};
    for (const key of Object.keys(props)) {
      assert(
        !/^(value|secret|secret_value|plaintext|password)$/i.test(key),
        `${skill.id} must not accept a secret as input: there is no path for a value to arrive that way`,
      );
    }
  }

  // The only thing a request for a secret can produce is a link, and the link text tells the model
  // to hand it over rather than ask for the value.
  const db = fakeDb();
  const result = await runSkill("vault.request_secret", {
    slot_key: "openai_api_key",
    label: "مفتاح OpenAI",
    allowed_actions: ["openai.chat"],
  }, ctxFor(db.supabase));
  assert(result.ok, result.text);
  assert(result.text.includes("?token="), "the answer is a link");
  assert(result.text.includes("متطلبش من المستخدم يكتب القيمة"), "the answer says not to ask for the value");
});

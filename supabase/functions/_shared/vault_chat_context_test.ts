// The vault in plain chat: the two messages the owner actually sent, and the rule that a secret is
// never asked for there.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  classifyVaultChatQuestion,
  planVaultChatQuestion,
  vaultChatAnswer,
  vaultChatInstruction,
  vaultFactsFor,
} from "./vault_chat_context.ts";
import type { VaultEntry, VaultGrant } from "./user_vault.ts";

const UID = "d3bf43e3-2032-4b96-90cf-e5328dff58e7";
const SECRET = "sk-live-DO-NOT-LEAK-0123456789";

function entry(over: Partial<VaultEntry> = {}): VaultEntry {
  return {
    slotKey: "openai_api_key",
    label: "مفتاح OpenAI",
    description: null,
    allowedActions: ["openai.chat"],
    maxUses: 500,
    usesCount: 12,
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-01T10:00:00Z",
    lastUsedAt: "2026-12-09T18:30:00Z",
    hasValue: true,
    ...over,
  };
}

function grant(over: Partial<VaultGrant> = {}): VaultGrant {
  return {
    grantId: "g1",
    slotKey: "openai_api_key",
    label: "مفتاح OpenAI",
    actionKey: "openai.chat",
    scope: "once",
    usesCount: 1,
    usesLimit: 1,
    status: "active",
    createdAt: "2026-12-09T18:00:00Z",
    expiresAt: null,
    lastUsedAt: "2026-12-09T18:30:00Z",
    revokedAt: null,
    ...over,
  };
}

function client(rows: { list?: unknown[]; grants?: unknown[] } = {}, fail = false) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const api = {
    calls,
    rpc: (name: string, args: Record<string, unknown> = {}) => {
      calls.push({ name, args });
      if (fail) return Promise.resolve({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
      if (name === "suly_service_vault_issue_link") {
        return Promise.resolve({ data: [{ link_token: "cap_tok_9", link_expires_at: "2026-12-09T22:30:00Z" }], error: null });
      }
      if (name === "suly_service_vault_list") {
        return Promise.resolve({ data: rows.list ?? [], error: null });
      }
      if (name === "suly_service_vault_list_grants") {
        return Promise.resolve({ data: rows.grants ?? [], error: null });
      }
      return Promise.resolve({ data: null, error: { message: "unexpected" } });
    },
  };
  return api;
}

Deno.test("the two messages the owner sent are recognised as vault questions", () => {
  assertEquals(classifyVaultChatQuestion("إيه اللي في خزنتي؟"), "list");
  assertEquals(classifyVaultChatQuestion("افتح لي خزنة الأسرار"), "open");
  assertEquals(classifyVaultChatQuestion("ايه اللي في الvault"), "list");
  assertEquals(classifyVaultChatQuestion("عامل ايه النهاردة"), null, "ordinary chat is left alone");
  assertEquals(classifyVaultChatQuestion("محتاج مفتاح OpenAI تستخدمه في الشغل"), "need_secret");
});

Deno.test("a vault with entries lists scope and counts, and never a value", () => {
  const answer = vaultChatAnswer(
    [entry({ ...{ decrypted_secret: SECRET } } as unknown as Partial<VaultEntry>)],
    [grant()],
  );
  assert(answer.includes("مفتاح OpenAI"), "the label");
  assert(answer.includes("openai.chat"), "what it may be used for");
  assert(answer.includes("12 من 500"), "usage against the ceiling");
  assert(answer.includes("مرة واحدة"), "the scope the person chose");
  assert(!answer.includes(SECRET), "no stored value in the answer");
});

Deno.test("the plan for a message separates listing, minting and asking", () => {
  assertEquals(planVaultChatQuestion("إيه اللي في خزنتي؟")?.kind, "answer");
  assertEquals(planVaultChatQuestion("افتح لي خزنة الأسرار")?.kind, "answer");
  assertEquals(planVaultChatQuestion("عايز أضيف مفتاح OpenAI")?.kind, "mint");
  assertEquals(planVaultChatQuestion("ابعتلي رابط أضيف فيه توكن GitHub")?.kind, "mint");
  assertEquals(planVaultChatQuestion("عايز أضيف سر")?.kind, "ask_service");
  assertEquals(planVaultChatQuestion("عامل ايه"), null);
});


// vaultFactsFor is the one that answers the vault question on every chat turn, so it gets tests and
// not a comment. Two rules, both his: a mint must not double the reply, and a listing may name what
// the vault holds and never what it holds it in.

Deno.test("a mint plan returns null, so the link reply is not doubled", async () => {
  let touched = false;
  const client = {
    rpc() {
      touched = true;
      throw new Error("a mint must not read the vault through the facts path");
    },
  } as any;
  for (const message of ["عايز أضيف مفتاح OpenAI", "ابعتلي رابط أضيف فيه توكن GitHub"]) {
    const facts = await vaultFactsFor(client, UID, message);
    assertEquals(facts, null, `a mint must hand the turn to the link reply: ${message}`);
  }
  assertEquals(touched, false, "the facts path read the vault for a mint");
});

Deno.test("a listing names the labels and the counts, and no value reaches the text", async () => {
  // The row carries a value on purpose. The RPC must never return one, and this asserts the second
  // wall as well: even if it did, the answer built from it cannot contain it.
  const client = {
    rpc(name: string) {
      if (name === "suly_service_vault_list") {
        return {
          data: [{
            slot_key: "openai_api_key",
            label: "مفتاح OpenAI",
            description: null,
            allowed_actions: ["openai.chat"],
            max_uses: 500,
            uses_count: 12,
            created_at: "2026-12-01T10:00:00Z",
            updated_at: "2026-12-01T10:00:00Z",
            last_used_at: "2026-12-09T18:30:00Z",
            has_value: true,
            value: SECRET,
          }],
          error: null,
        };
      }
      return { data: [], error: null };
    },
  } as any;
  const facts = await vaultFactsFor(client, UID, "إيه اللي في الخزنة");
  assert(facts !== null, "a listing must produce facts for her to answer from");
  assert(facts!.includes("مفتاح OpenAI"), "the label is missing");
  assert(facts!.includes("12"), "the use count is missing");
  assert(facts!.includes("500"), "the use limit is missing");
  assertEquals(facts!.includes(SECRET), false, "a secret value reached the text");

});

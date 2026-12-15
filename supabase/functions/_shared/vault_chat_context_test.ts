// The vault in plain chat: the two messages the owner actually sent, and the rule that a secret is
// never asked for there.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  classifyVaultChatQuestion,
  planVaultChatQuestion,
  vaultChatAnswer,
  vaultChatInstruction,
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


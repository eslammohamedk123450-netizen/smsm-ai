// supabase/functions/_shared/user_vault_label_masking_test.ts
//
// The mask is applied once, in this module's result mapping, so no caller can forget it. This test
// proves the seam: what comes out of the vault module - the listing entry, the grant, the link result
// that becomes a step description and a workspace row - never carries an address, while the label
// stored in his table keeps his own wording.

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  executeUserVaultTool,
  issueVaultCaptureLink,
  listUserVaultEntries,
  listUserVaultGrants,
  type VaultClient,
} from "./user_vault.ts";

const WEB_BASE = "https://example.test/smsm-ai";
const RAW_LABEL = "tavily — third.owner@example.com";
const SECOND_RAW = "agnes — other.person+work@mail.example.co.uk";

function readsAsAddress(text: string): boolean {
  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/.test(text)) return true;
  return /(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}/.test(text);
}

function assertNoAddress(text: string, where: string): void {
  assertEquals(readsAsAddress(text), false, `${where} still carries an address: ${text}`);
}

type Call = { fn: string; args: Record<string, unknown> | undefined };

function fakeClient(handler: (call: Call) => { data: unknown; error?: { message?: string } | null }) {
  const calls: Call[] = [];
  const client: VaultClient = {
    rpc(fn, args) {
      const call = { fn, args };
      calls.push(call);
      const result = handler(call);
      return Promise.resolve({ data: result.data, error: result.error ?? null });
    },
  };
  return { client, calls };
}

function listingClient() {
  return fakeClient((call) => {
    if (call.fn === "suly_service_vault_list") {
      return {
        data: [{
          slot_key: "tavily",
          label: RAW_LABEL,
          description: null,
          allowed_actions: ["read"],
          max_uses: 500,
          uses_count: 79,
          created_at: "2026-12-01T00:00:00Z",
          updated_at: "2026-12-10T00:00:00Z",
          last_used_at: "2026-12-10T09:00:00Z",
          has_value: true,
        }, {
          slot_key: "agnes",
          label: SECOND_RAW,
          description: null,
          allowed_actions: ["read"],
          max_uses: 500,
          uses_count: 4,
          created_at: "2026-12-01T00:00:00Z",
          updated_at: "2026-12-10T00:00:00Z",
          last_used_at: null,
          has_value: true,
        }],
      };
    }
    if (call.fn === "suly_service_vault_list_grants") {
      return {
        data: [{
          grant_id: "g1",
          slot_key: "tavily",
          label: RAW_LABEL,
          action_key: "vault.use",
          scope: "once",
          uses_count: 0,
          uses_limit: 1,
          effective_status: "active",
          created_at: "2026-12-10T00:00:00Z",
          expires_at: null,
          last_used_at: null,
          revoked_at: null,
        }],
      };
    }
    return { data: null, error: { message: "unexpected_rpc" } };
  });
}

Deno.test("the listing entry and the grant leave the module without an address", async () => {
  const { client } = listingClient();
  const entries = await listUserVaultEntries(client, "user-1");
  assertEquals(entries.length, 2);
  for (const entry of entries) assertNoAddress(entry.label, `listing entry ${entry.slotKey}`);
  assertEquals(entries[0].label.includes("tavily"), true, "the entry name survives");

  const grants = await listUserVaultGrants(client, "user-1");
  assertEquals(grants.length, 1);
  assertNoAddress(grants[0].label, "grant");
});

Deno.test("the tool result the model reads carries no address", async () => {
  const { client } = listingClient();
  const result = await executeUserVaultTool(client, "user-1", "vault.list", {}, WEB_BASE);
  const text = JSON.stringify(result);
  assertEquals(text.includes("@"), false, `an at sign reached the tool result: ${text.slice(0, 400)}`);
  const entries = (result as { entries?: Array<{ label: string }> }).entries ?? [];
  assertEquals(entries.length, 2);
  for (const entry of entries) assertNoAddress(entry.label, "tool result entry");
});

Deno.test("the link result is masked, and the label stored in his table keeps his wording", async () => {
  const { client, calls } = fakeClient(() => ({
    data: [{ link_token: "tok_123", link_expires_at: "2026-12-11T00:00:00Z" }],
  }));
  const link = await issueVaultCaptureLink(client, {
    userId: "user-1",
    slotKey: "tavily",
    label: RAW_LABEL,
    allowedActions: ["read"],
    description: "",
    webBaseUrl: WEB_BASE,
  });
  assertNoAddress(link.label, "link result label");
  assertEquals(link.label.includes("tavily"), true, "the entry name survives so the person can recognise the link");

  // The write path must carry his own wording, or his vault would be renamed by our redaction.
  const mintCall = calls.find((call) => call.fn === "suly_service_vault_issue_link");
  assertEquals(mintCall?.args?.p_label, RAW_LABEL, "the stored label must be the raw one");
});

Deno.test("what the link step records - metadata, description and result - carries no address", async () => {
  const { client } = fakeClient(() => ({
    data: [{ link_token: "tok_123", link_expires_at: "2026-12-11T00:00:00Z" }],
  }));
  const link = await issueVaultCaptureLink(client, {
    userId: "user-1",
    slotKey: "tavily",
    label: RAW_LABEL,
    allowedActions: ["read"],
    description: "",
    webBaseUrl: WEB_BASE,
  });
  // Built the way ai-router/index.ts builds it around its recordVaultLinkStep.
  const mint = { slotKey: link.slotKey, label: link.label, action: "read" };
  const metadata = { vault_link: { slot_key: mint.slotKey, label: mint.label, action: mint.action, minted: true } };
  const description = `إصدار رابط إضافة «${mint.label}» للسر ${mint.slotKey} — تم الإصدار.`;
  const stepResult = { slot_key: mint.slotKey, label: mint.label, action: mint.action, minted: true };
  const finalResult = `رابط إضافة «${mint.label}» أُصدر وسُلِّم في الرد.`;

  for (const [where, value] of [
    ["metadata.vault_link", JSON.stringify(metadata)],
    ["step description", description],
    ["step result", JSON.stringify(stepResult)],
    ["final result", finalResult],
  ] as const) {
    assertEquals(value.includes("@"), false, `an at sign reached the ${where}: ${value}`);
    assertNoAddress(value, where);
  }
});

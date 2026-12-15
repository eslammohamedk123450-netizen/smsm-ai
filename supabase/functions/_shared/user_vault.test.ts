import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  buildVaultCaptureUrl,
  buildVaultPermissionUrl,
  executeUserVaultTool,
  issueVaultCaptureLink,
  listUserVaultEntries,
  listUserVaultGrants,
  normalizeActionList,
  normalizeSlotKey,
  requestVaultPermission,
  resolveVaultWebBase,
  useUserSecret,
  userVaultTools,
  VaultUseError,
  VAULT_WEB_BASE_ENV,
  type VaultClient,
} from "./user_vault.ts";
import { encryptSecret, loadVaultKeys, vaultAad } from "./vault_crypto.ts";

const WEB_BASE = "https://example.test/smsm-ai";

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

Deno.test("slot and action keys are normalised and anything else is refused", () => {
  assertEquals(normalizeSlotKey("  OpenAI_API_Key  "), "openai_api_key");
  assertEquals(normalizeSlotKey("github.pat"), "github.pat");
  for (const bad of ["", "a", "-leading", "has space", "x".repeat(65), "emoji🙂"]) {
    let threw = false;
    try {
      normalizeSlotKey(bad);
    } catch {
      threw = true;
    }
    assertEquals(threw, true, `expected ${JSON.stringify(bad)} to be refused`);
  }

  assertEquals(normalizeActionList([" OpenAI.Chat ", "openai.chat", "openai.embeddings"]), [
    "openai.chat",
    "openai.embeddings",
  ]);
  for (const bad of [[], ["ok", "bad action"], ["ok", "ok2", "ok3", "ok4", "ok5", "ok6", "ok7", "ok8", "ok9", "ok10", "ok11", "ok12", "ok13", "ok14", "ok15", "ok16", "ok17", "ok18", "ok19", "ok20", "ok21"]]) {
    let threw = false;
    try {
      normalizeActionList(bad);
    } catch {
      threw = true;
    }
    assertEquals(threw, true, `expected ${JSON.stringify(bad)} to be refused`);
  }
});

Deno.test("the two link shapes carry the token once and never the base twice", () => {
  assertEquals(buildVaultCaptureUrl(`${WEB_BASE}/`, "abc123"), `${WEB_BASE}/vault?token=abc123`);
  assertEquals(buildVaultCaptureUrl(WEB_BASE, "a/b+c"), `${WEB_BASE}/vault?token=a%2Fb%2Bc`);
  assertEquals(buildVaultPermissionUrl(WEB_BASE, "abc123"), `${WEB_BASE}/vault-permission?token=abc123`);
  assertEquals(resolveVaultWebBase({ get: (key) => (key === VAULT_WEB_BASE_ENV ? WEB_BASE : undefined) }), WEB_BASE);
});

Deno.test("listing a vault returns metadata only, even if a row carries more", async () => {
  const { client } = fakeClient(() => ({
    data: [{
      slot_key: "openai_api_key",
      label: "OpenAI API key",
      description: null,
      allowed_actions: ["openai.chat"],
      max_uses: 3,
      uses_count: 1,
      created_at: "2026-12-09T10:00:00Z",
      updated_at: "2026-12-09T10:05:00Z",
      last_used_at: null,
      has_value: true,
      // A column that must never survive the mapping, whatever the database grows.
      decrypted_secret: "sk-should-never-travel",
    }],
  }));

  const entries = await listUserVaultEntries(client, "user-1");
  assertEquals(entries.length, 1);
  assertEquals(entries[0].slotKey, "openai_api_key");
  assertEquals(entries[0].allowedActions, ["openai.chat"]);
  assertEquals(entries[0].maxUses, 3);
  assertEquals(entries[0].usesCount, 1);
  assertEquals(entries[0].hasValue, true);
  assertEquals(Object.keys(entries[0]).sort(), [
    "allowedActions",
    "createdAt",
    "description",
    "hasValue",
    "label",
    "lastUsedAt",
    "maxUses",
    "slotKey",
    "updatedAt",
    "usesCount",
  ]);
});

Deno.test("issuing a capture link declares the scope and the ceiling in one call", async () => {
  const { client, calls } = fakeClient(() => ({
    data: [{ link_id: "11111111-1111-4111-8111-111111111111", link_token: "tok_abc", link_expires_at: "2026-12-09T11:00:00Z" }],
  }));

  const link = await issueVaultCaptureLink(client, {
    userId: "user-1",
    slotKey: "OpenAI_API_Key",
    label: "OpenAI API key",
    allowedActions: ["openai.chat"],
    description: "  ",
    maxUses: 3,
    ttlMinutes: 15,
    webBaseUrl: WEB_BASE,
  });

  assertEquals(calls[0].fn, "suly_service_vault_issue_link");
  assertEquals(calls[0].args, {
    p_user_id: "user-1",
    p_slot_key: "openai_api_key",
    p_label: "OpenAI API key",
    p_allowed_actions: ["openai.chat"],
    p_description: null,
    p_max_uses: 3,
    p_ttl_minutes: 15,
  });
  assertEquals(link.slotKey, "openai_api_key");
  assertEquals(link.url, `${WEB_BASE}/vault?token=tok_abc`);
  assertEquals(Object.keys(link).sort(), ["expiresAt", "label", "slotKey", "url"]);
});

Deno.test("a link with no scope, or a bad lifetime, is refused before any call", async () => {
  const { client, calls } = fakeClient(() => ({ data: [] }));
  await assertRejects(() => issueVaultCaptureLink(client, {
    userId: "user-1",
    slotKey: "openai_api_key",
    label: "OpenAI API key",
    allowedActions: [],
    webBaseUrl: WEB_BASE,
  }));
  for (const ttlMinutes of [0, 4, 1441]) {
    await assertRejects(() => issueVaultCaptureLink(client, {
      userId: "user-1",
      slotKey: "openai_api_key",
      label: "OpenAI API key",
      allowedActions: ["openai.chat"],
      ttlMinutes,
      webBaseUrl: WEB_BASE,
    }));
  }
  assertEquals(calls.length, 0);
});

Deno.test("a permission request names one secret and one action, and asks rather than assumes", async () => {
  const { client, calls } = fakeClient(() => ({
    data: [{ request_id: "22222222-2222-4222-8222-222222222222", request_token: "tok_perm", request_expires_at: "2026-12-09T11:00:00Z" }],
  }));

  const request = await requestVaultPermission(client, {
    userId: "user-1",
    slotKey: "openai_api_key",
    actionKey: "openai.chat",
    reason: "answer your question",
    webBaseUrl: WEB_BASE,
  });

  assertEquals(calls[0].fn, "suly_service_vault_request_permission");
  assertEquals(calls[0].args, {
    p_user_id: "user-1",
    p_slot_key: "openai_api_key",
    p_action_key: "openai.chat",
    p_reason: "answer your question",
    p_ttl_minutes: 30,
  });
  assertEquals(request.url, `${WEB_BASE}/vault-permission?token=tok_perm`);
  assertEquals(Object.keys(request).sort(), ["actionKey", "expiresAt", "slotKey", "url"]);
});

Deno.test("the model's vault tools list, mint links and ask - they never read a value", async () => {
  assertEquals(userVaultTools.map((tool) => tool.name).sort(), [
    "vault.list",
    "vault.request_permission",
    "vault.request_secret",
  ]);
  for (const tool of userVaultTools) {
    assertEquals(/read|reveal|show|get|use/i.test(tool.name), false, `${tool.name} looks like a value reader`);
  }
  // This loop used to assert that no vault tool needs approval, which contradicted the tool defined
  // in the same commit: vault.request_secret mints a link that can put a secret into the vault, so it
  // is a write and it stops at a preview. "Never reads a value" and "needs no approval" are different
  // claims, and only the first one is this test's title.
  const needsApproval = userVaultTools.filter((tool) => tool.requiresApproval).map((tool) => tool.name);
  assertEquals(needsApproval, ["vault.request_secret"], "only minting a secret link is a write");

  for (const name of ["vault.read_secret", "vault.get_value", "vault.use_secret"]) {
    await assertRejects(() => executeUserVaultTool(fakeClient(() => ({ data: [] })).client, "user-1", name, {}, WEB_BASE));
  }
});

Deno.test("vault.list through the tool layer stays value-free and shows usage", async () => {
  const { client } = fakeClient(() => ({
    data: [{
      slot_key: "github_pat",
      label: "GitHub token",
      description: "repo scope",
      allowed_actions: ["github.repo.read"],
      max_uses: 10,
      uses_count: 4,
      created_at: "2026-12-09T10:00:00Z",
      updated_at: "2026-12-09T10:00:00Z",
      last_used_at: "2026-12-09T10:30:00Z",
      has_value: true,
      secret: "ghp_should_never_travel",
    }],
  }));

  const result = await executeUserVaultTool(client, "user-1", "vault.list", {}, WEB_BASE);
  const serialised = JSON.stringify(result);
  assertEquals(serialised.includes("ghp_should_never_travel"), false);
  assertEquals(result.count, 1);
  const entry = (result.entries as Array<Record<string, unknown>>)[0];
  assertEquals(entry.slot_key, "github_pat");
  assertEquals(entry.uses_count, 4);
  assertEquals(entry.max_uses, 10);
  assertEquals(entry.allowed_actions, ["github.repo.read"]);
});

Deno.test("a granted use returns the value, and every refusal is typed", async () => {
  // A legacy row: enc_version 0, stored plaintext. The reader he has always had answers with it.
  const granted = fakeClient((call) =>
    call.fn === "suly_service_vault_use_secret"
      ? { data: "sk-live-value" }
      : { data: [{ blob: "sk-live-value", enc_version: 0 }] }
  );
  assertEquals(await useUserSecret(granted.client, "user-1", "openai_api_key", "openai.chat"), "sk-live-value");
  assertEquals(granted.calls.map((call) => call.fn), ["suly_service_vault_use_secret"]);

  const cases: Array<[string, string]> = [
    ["vault_permission_required", "permission_required"],
    ["vault_usage_ceiling_reached", "usage_ceiling_reached"],
    ["vault_action_not_permitted", "action_not_permitted"],
    ["vault_secret_missing", "secret_missing"],
    ["vault_permission_exhausted", "permission_exhausted"],
  ];
  for (const [message, code] of cases) {
    const refused = fakeClient(() => ({ data: null, error: { message } }));
    await assertRejects(
      () => useUserSecret(refused.client, "user-1", "openai_api_key", "openai.chat"),
      VaultUseError,
      code,
    );
  }

  const empty = fakeClient((call) =>
    call.fn === "suly_service_vault_use_secret"
      ? { data: null, error: { message: "vault_secret_encrypted" } }
      : { data: [{ blob: "", enc_version: 1 }] }
  );
  await assertRejects(() => useUserSecret(empty.client, "user-1", "openai_api_key", "openai.chat"), VaultUseError, "secret_missing");
});

Deno.test("a ciphertext row is decrypted in memory, and a missing key never falls back to plaintext", async () => {
  const key = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=";
  const aad = vaultAad("user-1", "openai_api_key");
  const keys = await loadVaultKeys({ get: (name: string) => (name === "VAULT_ENC_KEY" ? key : undefined) });
  const blob = await encryptSecret("sk-ciphertext-value", aad, keys);

  // The reader he already has refuses the row, and the ciphertext reader hands back the blob. Both
  // calls are asserted, because the order is what keeps every existing caller working.
  const encrypted = (row: { blob: string; enc_version: number }) =>
    fakeClient((call) =>
      call.fn === "suly_service_vault_use_secret"
        ? { data: null, error: { message: "vault_secret_encrypted" } }
        : { data: [row] }
    );

  const previous = Deno.env.get("VAULT_ENC_KEY");
  try {
    Deno.env.set("VAULT_ENC_KEY", key);
    const stored = encrypted({ blob, enc_version: 1 });
    assertEquals(await useUserSecret(stored.client, "user-1", "openai_api_key", "openai.chat"), "sk-ciphertext-value");
    assertEquals(stored.calls.map((call) => call.fn), [
      "suly_service_vault_use_secret",
      "suly_service_vault_use_secret_ciphertext",
    ]);

    // Wrong entry: the associated data binds the blob to one row.
    const wrongRow = encrypted({ blob, enc_version: 1 });
    await assertRejects(
      () => useUserSecret(wrongRow.client, "user-1", "github_pat", "github.repo.read"),
      VaultUseError,
      "secret_unreadable",
    );

    Deno.env.delete("VAULT_ENC_KEY");
    const noKey = encrypted({ blob, enc_version: 1 });
    // The important one: a missing key is typed and refuses. It must never return the stored bytes.
    await assertRejects(
      () => useUserSecret(noKey.client, "user-1", "openai_api_key", "openai.chat"),
      VaultUseError,
      "key_missing",
    );
  } finally {
    if (previous === undefined) Deno.env.delete("VAULT_ENC_KEY");
    else Deno.env.set("VAULT_ENC_KEY", previous);
  }
});

Deno.test("a plaintext reader that hands back an envelope is refused, never returned as a secret", async () => {
  const key = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=";
  const keys = await loadVaultKeys({ get: (name: string) => (name === "VAULT_ENC_KEY" ? key : undefined) });
  const blob = await encryptSecret("sk-ciphertext-value", vaultAad("user-1", "openai_api_key"), keys);

  const misordered = fakeClient(() => ({ data: blob }));
  await assertRejects(
    () => useUserSecret(misordered.client, "user-1", "openai_api_key", "openai.chat"),
    VaultUseError,
    "secret_unreadable",
  );
});

Deno.test("a deployment without the ciphertext reader says so, and does not invent a value", async () => {
  const missing = fakeClient((call) =>
    call.fn === "suly_service_vault_use_secret"
      ? { data: null, error: { message: "vault_secret_encrypted" } }
      : { data: null, error: { message: "PGRST202 Could not find the function public.suly_service_vault_use_secret_ciphertext" } }
  );
  await assertRejects(
    () => useUserSecret(missing.client, "user-1", "openai_api_key", "openai.chat"),
    VaultUseError,
    "not_provisioned",
  );
});

Deno.test("a value pasted into a label never reaches the vault listing", async () => {
  const { client } = fakeClient((call) => {
    if (call.fn === "suly_service_vault_list") {
      return {
        data: [
          { slot_key: "openrouter", label: "OpenRouter sk-or-v1-EXAMPLE0000000000000000000000", allowed_actions: ["llm.chat"], max_uses: 10, uses_count: 0, has_value: true },
          { slot_key: "github_pat", label: "github ghp_FAKE0000000000000000000000000000000000", allowed_actions: ["github.repo.read"], max_uses: 10, uses_count: 0, has_value: true },
          { slot_key: "supabase_service", label: "supabase-service-role-key-2026-12", allowed_actions: ["db.read"], max_uses: 10, uses_count: 0, has_value: true },
        ],
      };
    }
    return { data: [] };
  });

  const result = await executeUserVaultTool(client, "user-1", "vault.list", {}, WEB_BASE);
  const serialised = JSON.stringify(result);
  for (const value of ["sk-or-v1-EXAMPLE0000000000000000000000", "ghp_FAKE0000000000000000000000000000000000"]) {
    assertEquals(serialised.includes(value), false, "a value inside a label reached the listing");
  }
  // A name that is only a name stays readable, so the entry is still identifiable.
  const entries = result.entries as Array<Record<string, unknown>>;
  assertEquals(entries[2].label, "supabase-service-role-key-2026-12");
});

Deno.test("the audit listing keeps counts and statuses and drops anything else", async () => {
  const { client } = fakeClient(() => ({
    data: [{
      grant_id: "33333333-3333-4333-8333-333333333333",
      slot_key: "openai_api_key",
      label: "OpenAI API key",
      action_key: "openai.chat",
      scope: "always",
      uses_count: 2,
      uses_limit: 2,
      effective_status: "consumed",
      created_at: "2026-12-09T10:00:00Z",
      expires_at: null,
      last_used_at: "2026-12-09T10:20:00Z",
      revoked_at: null,
      decrypted_secret: "sk-should-never-travel",
    }],
  }));

  const grants = await listUserVaultGrants(client, "user-1");
  assertEquals(grants.length, 1);
  assertEquals(grants[0].scope, "always");
  assertEquals(grants[0].status, "consumed");
  assertEquals(grants[0].usesCount, 2);
  assertEquals(grants[0].usesLimit, 2);
  assertEquals(JSON.stringify(grants).includes("sk-should-never-travel"), false);
  assertEquals(Object.keys(grants[0]).sort(), [
    "actionKey",
    "createdAt",
    "expiresAt",
    "grantId",
    "label",
    "lastUsedAt",
    "revokedAt",
    "scope",
    "slotKey",
    "status",
    "usesCount",
    "usesLimit",
  ]);
});

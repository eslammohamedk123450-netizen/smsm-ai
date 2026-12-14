import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { resolveVaultProviderKey, vaultSlotForProvider } from "./vault_provider_key.ts";

Deno.test("vault provider keys: a provider type maps to its own vault family", () => {
  assertEquals(vaultSlotForProvider({ provider_type: "openrouter" })?.slotKey, "openrouter");
  assertEquals(vaultSlotForProvider({ provider_type: "google_ai" })?.slotKey, "gemini");
  assertEquals(vaultSlotForProvider({ provider_type: "gemini" })?.slotKey, "gemini");
  assertEquals(vaultSlotForProvider({ provider_type: "groq" })?.slotKey, "groq");
});

Deno.test("vault provider keys: a custom row pointing at a known provider still maps", () => {
  assertEquals(
    vaultSlotForProvider({ provider_type: "custom", base_url: "https://openrouter.ai/api/v1" })?.slotKey,
    "openrouter",
  );
  assertEquals(
    vaultSlotForProvider({ provider_type: "custom", base_url: "https://generativelanguage.googleapis.com/v1beta" })?.slotKey,
    "gemini",
  );
});

Deno.test("vault provider keys: a provider with no vault family lends nothing", () => {
  assertEquals(vaultSlotForProvider({ provider_type: "anthropic", base_url: "https://api.anthropic.com" }), null);
  assertEquals(vaultSlotForProvider({}), null);
});

Deno.test("vault provider keys: the person's key is returned with no registry id", async () => {
  const client = {
    rpc: (_fn: string, args: Record<string, unknown>) =>
      args.p_slot_key === "openrouter"
        ? Promise.resolve({ data: "or-key", error: null })
        : Promise.resolve({ data: null, error: { message: "secret_missing" } }),
  };
  assertEquals(await resolveVaultProviderKey(client, "user-1", { provider_type: "openrouter" }), {
    keyId: null,
    apiKey: "or-key",
    consecutiveFailures: 0,
  });
});

Deno.test("vault provider keys: no key means null, never an error the turn has to handle", async () => {
  const client = { rpc: () => Promise.resolve({ data: null, error: { message: "secret_missing" } }) };
  assertEquals(await resolveVaultProviderKey(client, "user-1", { provider_type: "openrouter" }), null);
  assertEquals(await resolveVaultProviderKey(null, "", { provider_type: "openrouter" }), null);
});

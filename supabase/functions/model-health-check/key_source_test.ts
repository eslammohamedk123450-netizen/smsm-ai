/**
 * Where the probe's credential comes from.
 *
 * Measured 17 Dec: the probe asked `suly_service_get_provider_api_key`, which reads
 * `ai_providers.api_key_vault_id` - a column that is NULL for every provider that moved to the
 * rotation table. The probe then recorded credential_unavailable against healthy models, and three
 * of those restricted 13 of them at 09:00, emptying the planner pool.
 *
 * These tests hold the two names, not "the call worked": which RPC is asked, in which order, and
 * that the legacy one is asked only when the rotation says the provider has no rotation rows.
 */
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { getModelKey } from "./index.ts";

type Call = { name: string; args: Record<string, unknown> };

function fakeClient(answers: Record<string, unknown>, calls: Call[]) {
  return {
    rpc(name: string, args: Record<string, unknown>) {
      calls.push({ name, args });
      return Promise.resolve({ data: answers[name] ?? null, error: null });
    },
  } as unknown as Parameters<typeof getModelKey>[0];
}

Deno.test("the key is read from the rotation table, and the legacy column is never asked", async () => {
  const calls: Call[] = [];
  const client = fakeClient({ suly_service_get_active_provider_key: { configured: true, api_key: "sk-rotation" } }, calls);
  const key = await getModelKey(client, 8, "deepseek-v4.1-flash:free");
  assertEquals(key, "sk-rotation");
  assertEquals(calls.map((call) => call.name), ["suly_service_get_active_provider_key"]);
  assertEquals(calls[0].args, { p_provider_id: 8, p_model_identifier: "deepseek-v4.1-flash:free" });
});

Deno.test("a provider with no rotation rows falls back to the legacy key, and only then", async () => {
  const calls: Call[] = [];
  const client = fakeClient({
    suly_service_get_active_provider_key: { configured: false, api_key: null },
    suly_service_get_provider_api_key: "sk-legacy",
  }, calls);
  const key = await getModelKey(client, 3, "gemini-3.5-flash-lite");
  assertEquals(key, "sk-legacy");
  assertEquals(calls.map((call) => call.name), [
    "suly_service_get_active_provider_key",
    "suly_service_get_provider_api_key",
  ]);
});

Deno.test("an exhausted rotation chain is a credential fact, not a quiet read of the old column", async () => {
  const calls: Call[] = [];
  const client = fakeClient({ suly_service_get_active_provider_key: { configured: true, api_key: null } }, calls);
  const key = await getModelKey(client, 8, "m");
  assertEquals(key, null);
  assertEquals(calls.map((call) => call.name), ["suly_service_get_active_provider_key"]);
});

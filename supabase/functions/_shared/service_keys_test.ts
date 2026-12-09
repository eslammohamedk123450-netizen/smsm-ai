import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { resolveServiceKey, SERVICE_SLOTS } from "./service_keys.ts";

const envWith = (values: Record<string, string>) => ({ get: (key: string) => values[key] });

Deno.test("service keys: the vault wins over the environment", async () => {
  const client = { rpc: async () => ({ data: "vault-key", error: null }) };
  const resolved = await resolveServiceKey(client, "user-1", SERVICE_SLOTS.search, envWith({ TAVILY_API_KEY: "env-key" }));
  assertEquals(resolved, { key: "vault-key", source: "vault" });
});

Deno.test("service keys: a vault refusal falls back to the environment", async () => {
  const client = { rpc: async () => ({ data: null, error: { message: "permission_required" } }) };
  const resolved = await resolveServiceKey(client, "user-1", SERVICE_SLOTS.search, envWith({ TAVILY_API_KEY: "env-key" }));
  assertEquals(resolved, { key: "env-key", source: "env" });
});

Deno.test("service keys: nothing anywhere resolves to null, never to an invented key", async () => {
  const client = { rpc: async () => ({ data: null, error: { message: "secret_missing" } }) };
  assertEquals(await resolveServiceKey(client, "user-1", SERVICE_SLOTS.search, envWith({})), null);
});

Deno.test("service keys: no user and no client means the environment only", async () => {
  const resolved = await resolveServiceKey(null, "", SERVICE_SLOTS.crawl, envWith({ FIRECRAWL_API_KEY: "env-crawl" }));
  assertEquals(resolved, { key: "env-crawl", source: "env" });
});

import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { resolveServiceKey, SERVICE_SLOTS } from "./service_keys.ts";


/** The public shape of a resolved key, without the internal slot name a distributor uses. */
const shape = (resolved: { key: string; source: string; service?: string } | null) =>
  resolved ? { key: resolved.key, source: resolved.source, service: resolved.service } : null;

const envWith = (values: Record<string, string>) => ({ get: (key: string) => values[key] });

Deno.test("service keys: the vault wins over the environment", async () => {
  const client = { rpc: async () => ({ data: "vault-key", error: null }) };
  const resolved = await resolveServiceKey(client, "user-1", SERVICE_SLOTS.search, envWith({ TAVILY_API_KEY: "env-key" }));
  assertEquals(shape(resolved), { key: "vault-key", source: "vault", service: "tavily" });
});

Deno.test("service keys: a vault refusal falls back to the environment", async () => {
  const client = { rpc: async () => ({ data: null, error: { message: "permission_required" } }) };
  const resolved = await resolveServiceKey(client, "user-1", SERVICE_SLOTS.search, envWith({ TAVILY_API_KEY: "env-key" }));
  assertEquals(shape(resolved), { key: "env-key", source: "env", service: "tavily" });
});

Deno.test("service keys: nothing anywhere resolves to null, never to an invented key", async () => {
  const client = { rpc: async () => ({ data: null, error: { message: "secret_missing" } }) };
  assertEquals(shape(await resolveServiceKey(client, "user-1", SERVICE_SLOTS.search, envWith({}))), null);
});

Deno.test("service keys: no user and no client means the environment only", async () => {
  const resolved = await resolveServiceKey(null, "", SERVICE_SLOTS.crawl, envWith({ FIRECRAWL_API_KEY: "env-crawl" }));
  assertEquals(shape(resolved), { key: "env-crawl", source: "env", service: "firecrawl" });
});

Deno.test("service keys: the vault is asked for the bare slot name first, with the read action", async () => {
  const calls: unknown[][] = [];
  const client = {
    rpc: async (_fn: string, args: Record<string, unknown>) => {
      calls.push([args.p_slot_key, args.p_action_key]);
      return { data: null, error: { message: "secret_missing" } };
    },
  };
  await resolveServiceKey(client, "user-1", SERVICE_SLOTS.search, envWith({}));
  assertEquals(calls[0], ["tavily", "read"]);
  assertEquals(calls[1], ["tavily_api_key", "search.web"]);
});

Deno.test("service keys: a key stored under the env-style name is still found", async () => {
  const client = {
    rpc: async (_fn: string, args: Record<string, unknown>) => {
      if (args.p_slot_key === "tavily_api_key" && args.p_action_key === "search.web") {
        return { data: "legacy-named-key", error: null };
      }
      return { data: null, error: { message: "secret_missing" } };
    },
  };
  assertEquals(shape(await resolveServiceKey(client, "user-1", SERVICE_SLOTS.search, envWith({}))), {
    key: "legacy-named-key",
    source: "vault",
    service: "tavily",
  });
});

Deno.test("service keys: every name refused means the environment, not an invented key", async () => {
  const client = { rpc: async () => ({ data: null, error: { message: "permission_required" } }) };
  assertEquals(shape(await resolveServiceKey(client, "user-1", SERVICE_SLOTS.search, envWith({}))), null);
});

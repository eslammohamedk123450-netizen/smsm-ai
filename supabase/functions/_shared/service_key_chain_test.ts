import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { SERVICE_SLOTS, serviceKeyChain, slotMatchesAlias } from "./service_keys.ts";


/** The public shape of a resolved key, without the internal slot name a distributor uses. */
const shape = (resolved: { key: string; source: string; service?: string } | null) =>
  resolved ? { key: resolved.key, source: resolved.source, service: resolved.service } : null;

const envWith = (values: Record<string, string>) => ({ get: (key: string) => values[key] });

type Entry = {
  slot_key: string;
  label: string;
  allowed_actions: string[];
  max_uses: number;
  uses_count: number;
  has_value: boolean;
};

function entry(slotKey: string, overrides: Partial<Entry> = {}): Entry {
  return {
    slot_key: slotKey,
    label: `${slotKey.split(/[0-9-]/)[0]} — owner@example.com`,
    allowed_actions: ["read"],
    max_uses: 500,
    uses_count: 0,
    has_value: true,
    created_at: "2026-12-13T00:00:00Z",
    updated_at: "2026-12-13T00:00:00Z",
    last_used_at: null,
    description: null,
    ...overrides,
  } as Entry;
}

/**
 * A vault with the adopted rows and a per-slot refusal list, so a test can spend the first keys and
 * watch the chain move on exactly the way a spent ceiling or a refused grant would make it.
 */
function vaultWith(entries: Entry[], refused: string[] = []) {
  const used: string[] = [];
  const listed: string[] = [];
  return {
    used,
    listed,
    client: {
      rpc: (fn: string, args: Record<string, unknown>) => {
        if (fn === "suly_service_vault_list") {
          listed.push(fn);
          return Promise.resolve({ data: entries, error: null });
        }
        const slot = String(args.p_slot_key);
        used.push(`${slot}:${args.p_action_key}`);
        if (refused.includes(slot)) {
          return Promise.resolve({ data: null, error: { message: "usage_ceiling_reached" } });
        }
        return Promise.resolve({ data: `key-of-${slot}`, error: null });
      },
    },
  };
}

Deno.test("slot names: a suffix belongs to the service, a different word does not", () => {
  assertEquals(slotMatchesAlias("speechify", "speechify"), true);
  assertEquals(slotMatchesAlias("speechify-solina-2", "speechify"), true);
  assertEquals(slotMatchesAlias("speechify_2", "speechify"), true);
  assertEquals(slotMatchesAlias("speechify.2", "speechify"), true);
  assertEquals(slotMatchesAlias("speechify2", "speechify"), false);
  assertEquals(slotMatchesAlias("deepgram", "speechify"), false);
});

Deno.test("chain: the exact slot is spent first, the adopted siblings after it", async () => {
  const vault = vaultWith([entry("speechify-solina-2"), entry("speechify-solina-3")], ["speechify", "speechify_api_key"]);
  const chain = await serviceKeyChain(vault.client, "user-1", SERVICE_SLOTS.speechOut, { env: envWith({}) });

  assertEquals(shape(await chain.next()), { key: "key-of-speechify-solina-2", source: "vault", service: "speechify" });
  assertEquals(shape(await chain.next()), { key: "key-of-speechify-solina-3", source: "vault", service: "speechify" });
  assertEquals(shape(await chain.next()), null);
  assertEquals(vault.used, ["speechify:read", "speechify_api_key:read", "speechify-solina-2:read", "speechify-solina-3:read"]);
});

Deno.test("chain: eleven keys of one service are tried in turn, never all at once", async () => {
  const entries = Array.from({ length: 11 }, (_, index) => entry(`speechify-${index + 1}`));
  const vault = vaultWith(entries, ["speechify", "speechify_api_key", "speechify-1", "speechify-2"]);
  const chain = await serviceKeyChain(vault.client, "user-1", SERVICE_SLOTS.speechOut, { env: envWith({}) });

  const first = await chain.next();
  assertEquals(first?.key, "key-of-speechify-3");
  // Four keys were spent to find it: the family's two fixed names, then the two siblings that were
  // refused. A resolution must not walk the whole vault before the caller has tried anything.
  assertEquals(vault.used.length, 5);
});

Deno.test("chain: the least used key of a family goes first", async () => {
  const entries = [
    entry("speechify-1", { uses_count: 400, max_uses: 500 }),
    entry("speechify-2", { uses_count: 3, max_uses: 500 }),
    entry("speechify-3", { uses_count: 120, max_uses: 500 }),
  ];
  const vault = vaultWith(entries, ["speechify", "speechify_api_key"]);
  const chain = await serviceKeyChain(vault.client, "user-1", SERVICE_SLOTS.speechOut, { env: envWith({}) });

  assertEquals((await chain.next())?.key, "key-of-speechify-2");
  assertEquals((await chain.next())?.key, "key-of-speechify-3");
  assertEquals((await chain.next())?.key, "key-of-speechify-1");
});

Deno.test("chain: a provider with no adapter is skipped without spending its key", async () => {
  const entries = [entry("gladia"), entry("deepgram"), entry("groq")];
  const vault = vaultWith(entries, ["groq", "groq_api_key"]);
  const chain = await serviceKeyChain(vault.client, "user-1", SERVICE_SLOTS.speechIn, {
    env: envWith({}),
    accept: (service) => service === "groq" || service === "deepgram" || service === "assemblyai",
  });

  assertEquals(shape(await chain.next()), { key: "key-of-deepgram", source: "vault", service: "deepgram" });
  assertEquals(vault.used.includes("gladia:read"), false);
});

Deno.test("chain: the environment answers only after every vault key is spent", async () => {
  const vault = vaultWith([], ["tavily", "tavily_api_key"]);
  const chain = await serviceKeyChain(vault.client, "user-1", SERVICE_SLOTS.search, {
    env: envWith({ TAVILY_API_KEY: "env-tavily" }),
  });

  assertEquals(shape(await chain.next()), { key: "env-tavily", source: "env", service: "tavily" });
  assertEquals(shape(await chain.next()), null);
});

Deno.test("chain: an entry's declared action is the one spent", async () => {
  const vault = vaultWith([entry("exa", { allowed_actions: ["search.web"] })], ["tavily", "tavily_api_key"]);
  const chain = await serviceKeyChain(vault.client, "user-1", SERVICE_SLOTS.search, { env: envWith({}) });

  assertEquals(shape(await chain.next()), { key: "key-of-exa", source: "vault", service: "exa" });
  assertEquals(vault.used.includes("exa:search.web"), true);
});

Deno.test("chain: a vault that cannot be listed still tries the exact names", async () => {
  const client = {
    rpc: (fn: string) => {
      if (fn === "suly_service_vault_list") {
        return Promise.resolve({ data: null, error: { message: "permission denied" } });
      }
      return Promise.resolve({ data: "the-key", error: null });
    },
  };
  const chain = await serviceKeyChain(client, "user-1", SERVICE_SLOTS.crawl, { env: envWith({}) });
  assertEquals(shape(await chain.next()), { key: "the-key", source: "vault", service: "firecrawl" });
});

Deno.test("chain: an entry with no stored value is not a candidate", async () => {
  const vault = vaultWith([entry("speechify-1", { has_value: false })], ["speechify", "speechify_api_key"]);
  const chain = await serviceKeyChain(vault.client, "user-1", SERVICE_SLOTS.speechOut, { env: envWith({}) });
  assertEquals(shape(await chain.next()), null);
});

Deno.test("chain: a slot named without the service is still found by its label", async () => {
  const vault = vaultWith([entry("key-12", { label: "deepgram — owner@example.com" })], ["groq", "groq_api_key"]);
  const chain = await serviceKeyChain(vault.client, "user-1", SERVICE_SLOTS.speechIn, {
    env: envWith({}),
    accept: (service) => service !== "gladia",
  });
  assertEquals(shape(await chain.next()), { key: "key-of-key-12", source: "vault", service: "deepgram" });
});

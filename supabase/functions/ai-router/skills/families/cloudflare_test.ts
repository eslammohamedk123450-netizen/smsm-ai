// Cloudflare reads: the token comes from the person's vault, the request goes to Cloudflare, and a
// refusal is a sentence rather than a silent empty list. The stub is the network; everything else is
// the real code path.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { CLOUDFLARE_ACTION, CLOUDFLARE_SLOT, CLOUDFLARE_API } from "../lib/cloudflare_rest.ts";
import { CLOUDFLARE_SKILLS } from "./cloudflare.ts";
import type { SkillSpec } from "../types.ts";

const TOKEN = "qa-cloudflare-token";
const UID = "d3bf43e3-2032-4b96-90cf-e5328dff58e7";

type Call = { url: string; auth: string };

function context(options: { token?: string | null; reply?: (url: string) => { status?: number; body: unknown } } = {}) {
  const calls: Call[] = [];
  const token = options.token === undefined ? TOKEN : options.token;
  const httpFetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ url, auth: headers.authorization ?? "" });
    const reply = options.reply ? options.reply(url) : { body: { success: true, result: [] } };
    return new Response(JSON.stringify(reply.body), {
      status: reply.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
  const ctx = {
    userId: UID,
    httpFetch,
    supabase: {
      rpc: (name: string, args: Record<string, unknown> = {}) => {
        if (name !== "suly_service_vault_use_secret") return Promise.resolve({ data: null, error: { message: "unknown" } });
        if (args.p_slot_key !== CLOUDFLARE_SLOT || args.p_action_key !== CLOUDFLARE_ACTION) {
          return Promise.resolve({ data: null, error: { message: "action_not_permitted" } });
        }
        return token === null
          ? Promise.resolve({ data: null, error: { message: "secret_missing" } })
          : Promise.resolve({ data: token, error: null });
      },
    },
  };
  return { ctx, calls };
}

// Type-only change from the deploy lane: SkillSpec.run is optional, so every call below was a
// type-check error and the registry gate would refuse every skill as infra_failed. The helper now
// hands back an entry whose run is known to exist. No assertion in this file changed.
function skill(id: string): SkillSpec & { run: NonNullable<SkillSpec["run"]> } {
  const found = CLOUDFLARE_SKILLS.find((entry) => entry.id === id);
  if (!found || !found.run) throw new Error(`missing skill ${id}`);
  return { ...found, run: found.run };
}

Deno.test("cloudflare.token_status: the vault token is verified with Cloudflare, and the token stays out of the answer", async () => {
  const { ctx, calls } = context({ reply: () => ({ body: { success: true, result: { id: "t1", status: "active" } } }) });
  const result = await skill("cloudflare.token_status").run({}, ctx as never);
  assertEquals(result.ok, true, result.text);
  assertEquals(calls.length, 1);
  assertEquals(calls[0].url.endsWith("/user/tokens/verify"), true, calls[0].url);
  assertEquals(calls[0].auth, `Bearer ${TOKEN}`);
  assert(!result.text.includes(TOKEN), "the token must never be read back to him");
  assert(result.text.includes("شغال"), result.text);
});

Deno.test("cloudflare.token_status: no token in the vault is a sentence, and nothing is asked of Cloudflare", async () => {
  const { ctx, calls } = context({ token: null });
  const result = await skill("cloudflare.token_status").run({}, ctx as never);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "not_connected");
  assertEquals(calls.length, 0);
});

Deno.test("cloudflare.list_zones: zones are read with the vault token, and the token never appears in the answer", async () => {
  const { ctx, calls } = context({
    reply: () => ({
      body: {
        success: true,
        result: [
          { id: "z1", name: "suly.cloud", status: "active", paused: false },
          { id: "z2", name: "example.com", status: "pending", paused: true },
        ],
      },
    }),
  });
  const result = await skill("cloudflare.list_zones").run({}, ctx as never);
  assertEquals(result.ok, true);
  assert(result.text.includes("suly.cloud"), result.text);
  assert(result.text.includes("موقوف"), "a paused zone must read as paused");
  assertEquals(calls.length, 1);
  assertEquals(calls[0].url.startsWith(`${CLOUDFLARE_API}/zones`), true);
  assertEquals(calls[0].auth, `Bearer ${TOKEN}`);
  assert(!result.text.includes(TOKEN), "the token must never be in the answer");
});

Deno.test("cloudflare.list_zones: no token in the vault is a sentence, not an empty list", async () => {
  const { ctx, calls } = context({ token: null });
  const result = await skill("cloudflare.list_zones").run({}, ctx as never);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "not_connected");
  assertEquals(calls.length, 0, "nothing is asked of Cloudflare without a token");
});

Deno.test("cloudflare.list_zones: a refused token is reported as refused and never retried", async () => {
  const { ctx, calls } = context({ reply: () => ({ status: 403, body: { success: false, errors: [{ message: "Invalid API Token" }] } }) });
  const result = await skill("cloudflare.list_zones").run({}, ctx as never);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "token_refused");
  assertEquals(calls.length, 1);
});

Deno.test("cloudflare.dns_records: dns records are read for the zone the person named", async () => {
  const { ctx, calls } = context({
    reply: (url) => {
      if (url.includes("/zones?name=")) {
        return { body: { success: true, result: [{ id: "z1", name: "suly.cloud" }] } };
      }
      return {
        body: {
          success: true,
          result: [
            { type: "A", name: "suly.cloud", content: "203.0.113.10", proxied: true, ttl: 1 },
            { type: "CNAME", name: "solina.suly.cloud", content: "x.pages.dev", proxied: false, ttl: 1 },
          ],
        },
      };
    },
  });
  const result = await skill("cloudflare.dns_records").run({ zone: "suly.cloud" }, ctx as never);
  assertEquals(result.ok, true);
  assert(result.text.includes("solina.suly.cloud"), result.text);
  assert(result.text.includes("بروكسي"), "a proxied record must say so");
  assertEquals(calls.length, 2);
  assertEquals(calls[1].url.includes("/zones/z1/dns_records"), true);
});

Deno.test("cloudflare.dns_records: an unknown zone is named as unknown, not as an empty list of records", async () => {
  const { ctx } = context({ reply: () => ({ body: { success: true, result: [] } }) });
  const result = await skill("cloudflare.dns_records").run({ zone: "not-mine.example" }, ctx as never);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "zone_not_found");
});

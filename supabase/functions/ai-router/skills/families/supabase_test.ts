// Supabase reads: the token comes from the person's vault, the request goes to the Management API,
// and each refusal is its own sentence. The stub is the network; everything else is the real path.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { SUPABASE_ACTION, SUPABASE_API, SUPABASE_SLOT } from "../lib/supabase_rest.ts";
import { SUPABASE_SKILLS } from "./supabase.ts";
import type { SkillSpec } from "../types.ts";

const TOKEN = "sbp_qa_supabase_token";
const UID = "d3bf43e3-2032-4b96-90cf-e5328dff58e7";

type Call = { url: string; auth: string };

function context(options: { token?: string | null; reply?: (url: string) => { status?: number; body: unknown } } = {}) {
  const calls: Call[] = [];
  const token = options.token === undefined ? TOKEN : options.token;
  const httpFetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ url, auth: headers.authorization ?? "" });
    const reply = options.reply ? options.reply(url) : { body: [] };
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
        if (args.p_slot_key !== SUPABASE_SLOT || args.p_action_key !== SUPABASE_ACTION) {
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
  const found = SUPABASE_SKILLS.find((entry) => entry.id === id);
  if (!found || !found.run) throw new Error(`missing skill ${id}`);
  return { ...found, run: found.run };
}

Deno.test("supabase.list_projects: projects are read with the vault token, and the token stays out of the answer", async () => {
  const { ctx, calls } = context({
    reply: () => ({
      body: [
        { ref: "razvryvazmqvvqkzetuo", name: "Solina", region: "eu-central-1", status: "ACTIVE_HEALTHY", organization_slug: "suly" },
        { ref: "abcdefghijklmnopqrst", name: "Suly Studio", region: "us-east-1", status: "INACTIVE", organization_slug: "suly" },
      ],
    }),
  });
  const result = await skill("supabase.list_projects").run({}, ctx as never);
  assertEquals(result.ok, true);
  assert(result.text.includes("2 مشروع"), result.text);
  assert(result.text.includes("Solina (razvryvazmqvvqkzetuo) — شغال"), result.text);
  assert(result.text.includes("Suly Studio") && result.text.includes("واقف"), result.text);
  assertEquals(calls.length, 1);
  assertEquals(calls[0].url, `${SUPABASE_API}/projects`);
  assertEquals(calls[0].auth, `Bearer ${TOKEN}`);
  assert(!result.text.includes(TOKEN), "the token must never be in the answer");
});

Deno.test("supabase.list_projects: no token is a sentence, and nothing is asked of Supabase", async () => {
  const { ctx, calls } = context({ token: null });
  const result = await skill("supabase.list_projects").run({}, ctx as never);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "not_connected");
  assertEquals(calls.length, 0);
});

Deno.test("supabase.list_projects: a refused token, a rate limit and a server error are three sentences", async () => {
  const refused = await skill("supabase.list_projects").run({}, context({ reply: () => ({ status: 401, body: { message: "Unauthorized" } }) }).ctx as never);
  assertEquals(refused.refused, "token_refused");
  const limited = await skill("supabase.list_projects").run({}, context({ reply: () => ({ status: 429, body: {} }) }).ctx as never);
  assertEquals(limited.refused, "rate_limited");
  const broken = await skill("supabase.list_projects").run({}, context({ reply: () => ({ status: 500, body: {} }) }).ctx as never);
  assertEquals(broken.refused, "request_failed");
});

Deno.test("supabase.list_projects: an empty account is an answer, not a broken connection", async () => {
  const result = await skill("supabase.list_projects").run({}, context({ reply: () => ({ body: [] }) }).ctx as never);
  assertEquals(result.ok, true);
  assert(result.text.includes("مفيش مشاريع"), result.text);
});

Deno.test("supabase.list_organizations: organizations are listed by name and slug", async () => {
  const { ctx, calls } = context({ reply: () => ({ body: [{ slug: "suly", name: "Suly Technologies" }] }) });
  const result = await skill("supabase.list_organizations").run({}, ctx as never);
  assertEquals(result.ok, true);
  assert(result.text.includes("- Suly Technologies (suly)"), result.text);
  assertEquals(calls[0].url, `${SUPABASE_API}/organizations`);
});

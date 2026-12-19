// A request that needs the mailbox with nothing linked: the turn comes back with a sign-in link.
// Real registry, real family, real executor; only the network and the database are faked.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runSkill } from "../runner.ts";
import { notConnectedTurnReply } from "../../../_shared/connect_link.ts";
import type { SkillContext } from "../types.ts";

const REQ = "7b0f6b0e-6a0f-4a52-9a3a-0c6a3a7e1f11";
const LINK = "https://backend.composio.dev/api/v3/s/link-abc";

interface Call { url: string; body: Record<string, unknown> | null }

/** No Gmail account is linked. The connect link either answers or fails, as the flag says. */
function world(options: { link: "ok" | "fail" } = { link: "ok" }) {
  const calls: Call[] = [];
  const realFetch = globalThis.fetch;
  let minted = 0;
  globalThis.fetch = ((input: Request | URL | string, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url, body });
    if (url.includes("/connected_accounts/link")) {
      if (options.link === "fail") return Promise.resolve(new Response(JSON.stringify({ error: "nope" }), { status: 500 }));
      minted += 1;
      return Promise.resolve(new Response(JSON.stringify({ redirect_url: `https://backend.composio.dev/api/v3/s/link-${minted}` }), { status: 200 }));
    }
    if (url.includes("/auth_configs")) {
      return Promise.resolve(new Response(JSON.stringify({ items: [{ id: "ac_1", is_composio_managed: true, status: "ACTIVE", toolkit: { slug: "gmail" } }] }), { status: 200 }));
    }
    // The account list: nothing linked.
    return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
  }) as typeof fetch;
  const tokens: { userId: string }[] = [];
  const supabase = {
    rpc: (name: string, args?: Record<string, unknown>) => {
      if (name === "suly_service_get_composio_api_key") return Promise.resolve({ data: "ck_test", error: null });
      if (name === "suly_mint_connect_token") {
        if (options.link === "fail") return Promise.resolve({ data: null, error: { message: "no token" } });
        tokens.push({ userId: String(args?.p_user_id ?? "") });
        return Promise.resolve({ data: `tok-${tokens.length}`, error: null });
      }
      return Promise.resolve({ data: null, error: { message: "unexpected rpc" } });
    },
  };
  return {
    calls,
    tokens,
    supabase,
    linkCalls: () => calls.filter((call) => call.url.includes("/connected_accounts/link")),
    restore: () => { globalThis.fetch = realFetch; },
  };
}

const ctxFor = (w: ReturnType<typeof world>, userId: string): SkillContext => ({ supabase: w.supabase, userId });

Deno.test("a request that needs the mailbox with nothing linked comes back with a real sign-in link", async () => {
  const w = world();
  try {
    const out = await runSkill("gmail.search", { query: "is:unread" }, ctxFor(w, "user-1"));
    assertEquals(out.ok, false);
    assertEquals(out.refused, "gmail_not_connected");
    // Our own page, carrying a single-use token. The vendor's sign-in address is plumbing and never
    // reaches him: it landed in his chat as connect.composio.dev on 13 Dec, which is why this holds.
    // 19 Dec: the page is served at the trailing-slash path and 301s without it, so the link now carries
    // the slash. The property is unchanged: our own page, with a single-use token, and no vendor domain.
    assert(out.text.includes("https://solina.suly.cloud/connect/gmail/?t=tok-1"), out.text);
    assert(!out.text.includes("composio"), "no vendor domain in the sentence");
    assert(out.text.includes("مش مربوط"), "the reply still says the account is not linked");
    assert(out.text.includes("صفحة الربط"), "the reply says what to open");
    // Nothing a person reads names the app, the provider or an internal id. The link is the
    // provider's own address, so the wording is checked with the url taken out.
    assert(!/gmail|composio|toolkit/i.test(out.text.replace(/https?:\/\/\S+/g, "")), out.text);
    // What the turn will send is exactly this text: the router takes it from the skill result, so a
    // planner that paraphrases cannot drop the link.
    assertEquals(notConnectedTurnReply(out.refused, out.text), out.text);
    assertEquals(w.tokens.map((t) => t.userId), ["user-1"], "the token is minted for the signed-in user");
  } finally { w.restore(); }
});

Deno.test("each turn mints its own link for its own user; nothing is cached or shared", async () => {
  const w = world();
  try {
    const first = await runSkill("gmail.search", { query: "is:unread" }, ctxFor(w, "user-1"));
    const second = await runSkill("gmail.search", { query: "is:unread" }, ctxFor(w, "user-2"));
    assert(first.text.includes("t=tok-1"), first.text);
    assert(second.text.includes("t=tok-2"), second.text);
    assert(!first.text.includes("t=tok-2"));
    assertEquals(w.tokens.map((t) => t.userId), ["user-1", "user-2"]);
  } finally { w.restore(); }
});

Deno.test("when no link can be prepared the reply says so and carries no url at all", async () => {
  const w = world({ link: "fail" });
  try {
    const out = await runSkill("gmail.search", { query: "is:unread" }, ctxFor(w, "user-1"));
    assertEquals(out.ok, false);
    assertEquals(out.refused, "gmail_not_connected");
    assert(!out.text.includes("http"), out.text);
    assert(out.text.includes("مش مربوط"), out.text);
    assert(out.text.includes("صفحة الحساب"), "it says where to connect");
    assertEquals(w.linkCalls().length, 0, "and no vendor link is minted for the reply at all");
  } finally { w.restore(); }
});

Deno.test("a linked mailbox never mints a link", async () => {
  const realFetch = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = ((input: Request | URL | string) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("/tools/execute/")) return Promise.resolve(new Response(JSON.stringify({ successful: true, data: { messages: [] } }), { status: 200 }));
    return Promise.resolve(new Response(JSON.stringify({ items: [{ id: "ca_1", status: "ACTIVE" }] }), { status: 200 }));
  }) as typeof fetch;
  const supabase = { rpc: (name: string) => name === "suly_service_get_composio_api_key" ? Promise.resolve({ data: "ck_test", error: null }) : Promise.resolve({ data: null, error: { message: "unexpected" } }) };
  try {
    const out = await runSkill("gmail.search", { query: "is:unread" }, { supabase, userId: "user-1" } as SkillContext);
    assertEquals(out.ok, true, out.text);
    assert(!calls.some((url) => url.includes("/connected_accounts/link")));
  } finally { globalThis.fetch = realFetch; }
});

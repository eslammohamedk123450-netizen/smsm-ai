// The Supabase OAuth protocol half: PKCE, the authorize URL, and what a token response must carry.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  authorizeUrl,
  exchangeCodeForTokens,
  pkcePair,
  readSupabaseOAuthApp,
  refreshAccessToken,
  SUPABASE_AUTHORIZE_URL,
  SUPABASE_CALLBACK_URL,
  SUPABASE_TOKEN_URL,
  type SupabaseOAuthConfig,
} from "./supabase_oauth.ts";

const CONFIG: SupabaseOAuthConfig = {
  clientId: "client-abc",
  clientSecret: "secret-xyz",
  redirectUri: SUPABASE_CALLBACK_URL,
};

type Call = { url: string; auth: string; body: string };

function stub(response: { status?: number; body: unknown }, calls: Call[]) {
  return (async (input: string | URL | Request, init: RequestInit = {}) => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ url: String(input), auth: headers.authorization ?? "", body: String(init.body ?? "") });
    return new Response(JSON.stringify(response.body), {
      status: response.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
}

Deno.test("the PKCE pair is fresh each time and the challenge is the verifier's SHA-256", async () => {
  const first = await pkcePair();
  const second = await pkcePair();
  assert(first.verifier.length >= 43 && first.verifier.length <= 128, `verifier length ${first.verifier.length}`);
  assert(first.verifier !== second.verifier, "a reused verifier would weaken every handshake");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(first.verifier));
  let binary = "";
  for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
  const expected = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  assertEquals(first.challenge, expected);
  assert(!first.challenge.includes("="), "base64url, no padding");
});

Deno.test("the authorize URL carries every parameter Supabase requires, and no secret", async () => {
  const pkce = await pkcePair();
  const url = new URL(authorizeUrl(CONFIG, "state-1", pkce.challenge));
  assertEquals(`${url.origin}${url.pathname}`, SUPABASE_AUTHORIZE_URL);
  assertEquals(url.searchParams.get("client_id"), "client-abc");
  assertEquals(url.searchParams.get("redirect_uri"), SUPABASE_CALLBACK_URL);
  assertEquals(url.searchParams.get("response_type"), "code");
  assertEquals(url.searchParams.get("state"), "state-1");
  assertEquals(url.searchParams.get("code_challenge"), pkce.challenge);
  assertEquals(url.searchParams.get("code_challenge_method"), "S256");
  assert(!url.toString().includes("secret-xyz"), "the client secret must never travel in a URL");
});

Deno.test("the code exchange posts the verifier with basic auth and reads the tokens", async () => {
  const calls: Call[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = stub({
    body: {
      access_token: "sbp_access",
      refresh_token: "sbp_refresh",
      expires_in: 3600,
      scope: "all",
      project_refs: ["abcdefghijklmnopqrst"],
    },
  }, calls);
  try {
    const tokens = await exchangeCodeForTokens(CONFIG, "code-1", "verifier-1");
    assert(tokens);
    assertEquals(tokens?.accessToken, "sbp_access");
    assertEquals(tokens?.refreshToken, "sbp_refresh");
    assertEquals(tokens?.scope, "all");
    assertEquals(JSON.stringify(tokens?.projectRefs), JSON.stringify(["abcdefghijklmnopqrst"]));
    assert(typeof tokens?.expiresAt === "string" && tokens.expiresAt.length > 10);
    assertEquals(calls.length, 1);
    assertEquals(calls[0].url, SUPABASE_TOKEN_URL);
    assertEquals(calls[0].auth, `Basic ${btoa("client-abc:secret-xyz")}`);
    const form = new URLSearchParams(calls[0].body);
    assertEquals(form.get("grant_type"), "authorization_code");
    assertEquals(form.get("code"), "code-1");
    assertEquals(form.get("code_verifier"), "verifier-1");
    assertEquals(form.get("redirect_uri"), SUPABASE_CALLBACK_URL);
  } finally {
    globalThis.fetch = realFetch;
  }
});

Deno.test("a refused exchange is null, not a half-built token", async () => {
  const calls: Call[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = stub({ status: 400, body: { error: "invalid_grant" } }, calls);
  try {
    assertEquals(await exchangeCodeForTokens(CONFIG, "code-1", "verifier-1"), null);
  } finally {
    globalThis.fetch = realFetch;
  }
});

Deno.test("a refresh sends the refresh grant and a dead grant comes back null", async () => {
  const calls: Call[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = stub({ body: { access_token: "sbp_new", refresh_token: "sbp_refresh_2", expires_in: 3600 } }, calls);
  try {
    const tokens = await refreshAccessToken(CONFIG, "sbp_refresh");
    assertEquals(tokens?.accessToken, "sbp_new");
    const form = new URLSearchParams(calls[0].body);
    assertEquals(form.get("grant_type"), "refresh_token");
    assertEquals(form.get("refresh_token"), "sbp_refresh");
  } finally {
    globalThis.fetch = realFetch;
  }

  const dead: Call[] = [];
  const realFetch2 = globalThis.fetch;
  globalThis.fetch = stub({ status: 401, body: { error: "invalid_grant" } }, dead);
  try {
    assertEquals(await refreshAccessToken(CONFIG, "gone"), null);
  } finally {
    globalThis.fetch = realFetch2;
  }
});

Deno.test("an unconfigured app reads as null, and a configured one carries the redirect it stored", async () => {
  const none = await readSupabaseOAuthApp({
    rpc: () => Promise.resolve({ data: [{ configured: false }], error: null }),
  });
  assertEquals(none, null);

  const configured = await readSupabaseOAuthApp({
    rpc: () => Promise.resolve({
      data: [{ configured: true, client_id: "client-abc", client_secret: "secret-xyz", redirect_uri: "https://solina.suly.cloud/connect/supabase/callback" }],
      error: null,
    }),
  });
  assertEquals(configured?.clientId, "client-abc");
  assertEquals(configured?.redirectUri, SUPABASE_CALLBACK_URL);
});

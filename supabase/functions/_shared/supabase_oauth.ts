// Supabase OAuth, with no token for him to paste.
//
// He asked for a button, the way GitHub works, and Supabase supports exactly that: an OAuth app we
// publish in his organization, a consent screen that carries our name, and access and refresh tokens
// that arrive on our callback. This module is the protocol half: the PKCE pair, the authorize URL,
// the code exchange, and the refresh. The tokens are handled by the caller and never leave it.
//
// Three rules kept here:
//   * the client secret is only ever read server-side, for the token call, and never returned;
//   * PKCE is used even though we hold a secret, because it costs nothing and it binds the code to
//     the browser that started the handshake;
//   * a refresh that fails is reported, never retried with a different credential.

export const SUPABASE_AUTHORIZE_URL = "https://api.supabase.com/v1/oauth/authorize";
export const SUPABASE_TOKEN_URL = "https://api.supabase.com/v1/oauth/token";
export const SITE = "https://solina.suly.cloud";
export const SUPABASE_CALLBACK_URL = `${SITE}/connect/supabase/callback`;

export interface SupabaseOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

type RpcClient = { rpc: (name: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };

/** The registration, secret included, for the length of one server call. */
export async function readSupabaseOAuthApp(service: RpcClient): Promise<SupabaseOAuthConfig | null> {
  const { data, error } = await service.rpc("suly_supabase_app_config");
  if (error) return null;
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
  if (!row || row.configured !== true) return null;
  const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
  const config: SupabaseOAuthConfig = {
    clientId: text(row.client_id),
    clientSecret: text(row.client_secret),
    redirectUri: text(row.redirect_uri) || SUPABASE_CALLBACK_URL,
  };
  if (!config.clientId || !config.clientSecret) return null;
  return config;
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export interface PkcePair {
  verifier: string;
  challenge: string;
}

/** A fresh verifier and its S256 challenge. 32 random bytes, base64url, inside RFC 7636's range. */
export async function pkcePair(): Promise<PkcePair> {
  const random = new Uint8Array(32);
  crypto.getRandomValues(random);
  const verifier = base64Url(random);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: base64Url(new Uint8Array(digest)) };
}

/** Where the browser goes to see Supabase's own consent screen. */
export function authorizeUrl(config: SupabaseOAuthConfig, state: string, challenge: string): string {
  const url = new URL(SUPABASE_AUTHORIZE_URL);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

export interface SupabaseTokens {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  scope: string | null;
  /** The projects the grant covers, or null when it covers every project in the organization. */
  projectRefs: unknown;
}

function tokensFrom(body: Record<string, unknown> | null): SupabaseTokens | null {
  if (!body) return null;
  const accessToken = typeof body.access_token === "string" ? body.access_token.trim() : "";
  if (!accessToken) return null;
  const expiresIn = Number(body.expires_in);
  return {
    accessToken,
    refreshToken: typeof body.refresh_token === "string" && body.refresh_token.trim() ? body.refresh_token.trim() : null,
    expiresAt: Number.isFinite(expiresIn) && expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000).toISOString() : null,
    scope: typeof body.scope === "string" ? body.scope : null,
    projectRefs: body.project_refs ?? null,
  };
}

async function tokenRequest(config: SupabaseOAuthConfig, form: Record<string, string>): Promise<SupabaseTokens | null> {
  const response = await fetch(SUPABASE_TOKEN_URL, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      accept: "application/json",
      // Basic auth with the client id and secret, as Supabase's OAuth app documentation requires.
      authorization: `Basic ${btoa(`${config.clientId}:${config.clientSecret}`)}`,
    },
    body: new URLSearchParams(form).toString(),
  });
  if (!response.ok) return null;
  const body = await response.json().catch(() => null) as Record<string, unknown> | null;
  return tokensFrom(body);
}

/** Turns the code Supabase sent to our callback into tokens. Server-side only. */
export async function exchangeCodeForTokens(config: SupabaseOAuthConfig, code: string, verifier: string): Promise<SupabaseTokens | null> {
  return await tokenRequest(config, {
    grant_type: "authorization_code",
    code,
    redirect_uri: config.redirectUri,
    code_verifier: verifier,
  });
}

/** A new access token from the refresh token. Null means the grant is gone and the person reconnects. */
export async function refreshAccessToken(config: SupabaseOAuthConfig, refreshToken: string): Promise<SupabaseTokens | null> {
  return await tokenRequest(config, { grant_type: "refresh_token", refresh_token: refreshToken });
}

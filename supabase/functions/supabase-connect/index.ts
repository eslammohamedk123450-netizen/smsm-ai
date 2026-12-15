// The Supabase button: our own OAuth app, his consent screen, nothing pasted.
//
// POST ?action=start_self   (signed-in page)            -> { ok, url }
// POST ?action=callback     { code, state }              -> { ok }
// POST ?action=status       (signed-in page)            -> { ok, connected, scope }
// POST ?action=disconnect   (signed-in page)            -> { ok, revoked }
// POST ?action=register     { client_id, client_secret } owner only -> { ok }
//
// The caller is always the person their own bearer token says they are: no user id is ever read
// from a body, because the project's publishable key is itself a valid JWT and a body-supplied id
// would be an unauthenticated claim to be someone else.
//
// Registering the app is the owner's own act: he creates the OAuth app in his Supabase
// organization, and the client id and secret reach this function from our own page over TLS, never
// through a chat. Once stored, the secret is only ever read inside a token call.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { corsHeadersForRequest, handleCorsPreflight } from "../_shared/cors.ts";
import {
  authorizeUrl,
  exchangeCodeForTokens,
  pkcePair,
  readSupabaseOAuthApp,
  SUPABASE_CALLBACK_URL,
} from "../_shared/supabase_oauth.ts";
import { PLATFORM_OWNER_USER_ID } from "../_shared/owner.ts";

const ALLOWED_METHODS = "POST, OPTIONS";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const service = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });

/** The product owner. Registering the app is his to run; nobody else's session opens it. */


const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const json = (status: number, body: Record<string, unknown>, request: Request): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...corsHeadersForRequest(request, "", ALLOWED_METHODS),
    },
  });

async function callerUserId(request: Request): Promise<string | null> {
  const userJwt = request.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!userJwt) return null;
  const { data, error } = await service.auth.getUser(userJwt);
  if (error) return null;
  const id = data?.user?.id;
  return typeof id === "string" && UUID.test(id) ? id : null;
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await request.json();
    return body && typeof body === "object" ? body as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

Deno.serve(async (request: Request) => {
  const preflight = handleCorsPreflight(request);
  if (preflight) return preflight;
  if (request.method !== "POST") return json(405, { ok: false, reason: "method_not_allowed" }, request);

  const action = new URL(request.url).searchParams.get("action") ?? "start_self";
  const bodyless = action === "start_self" || action === "status" || action === "disconnect";
  const parsed = await readBody(request);
  if (!parsed && !bodyless) return json(400, { ok: false, reason: "bad_request" }, request);
  const body: Record<string, unknown> = parsed ?? {};

  if (action === "register") {
    const userId = await callerUserId(request);
    if (!userId || userId !== PLATFORM_OWNER_USER_ID) return json(403, { ok: false, reason: "not_owner" }, request);
    const clientId = typeof body.client_id === "string" ? body.client_id.trim() : "";
    const clientSecret = typeof body.client_secret === "string" ? body.client_secret.trim() : "";
    if (!clientId || !clientSecret) return json(400, { ok: false, reason: "missing_credentials" }, request);
    const { error } = await service.rpc("suly_supabase_app_store", {
      p_client_id: clientId,
      p_client_secret: clientSecret,
      p_redirect_uri: SUPABASE_CALLBACK_URL,
      p_registered_by: userId,
    });
    if (error) {
      console.log(JSON.stringify({ fn: "supabase-connect", stage: "store", error: String(error.message ?? "").slice(0, 120) }));
      return json(200, { ok: false, reason: "store_failed" }, request);
    }
    return json(200, { ok: true, redirect_uri: SUPABASE_CALLBACK_URL }, request);
  }

  if (action === "start_self") {
    const userId = await callerUserId(request);
    if (!userId) return json(401, { ok: false, reason: "unauthorized" }, request);
    const config = await readSupabaseOAuthApp(service);
    if (!config) return json(200, { ok: false, reason: "not_configured" }, request);
    const pkce = await pkcePair();
    const { data: state, error } = await service.rpc("suly_supabase_state_create", {
      p_user_id: userId,
      p_code_verifier: pkce.verifier,
    });
    if (error || typeof state !== "string" || !state.trim()) {
      console.log(JSON.stringify({ fn: "supabase-connect", stage: "state", error: String(error?.message ?? "").slice(0, 120) }));
      return json(200, { ok: false, reason: "unavailable" }, request);
    }
    return json(200, { ok: true, url: authorizeUrl(config, state.trim(), pkce.challenge) }, request);
  }

  if (action === "callback") {
    const code = typeof body.code === "string" ? body.code.trim() : "";
    const state = typeof body.state === "string" ? body.state.trim() : "";
    if (!state) return json(400, { ok: false, reason: "bad_request" }, request);
    const { data: claim, error } = await service.rpc("suly_supabase_state_claim", { p_state: state });
    if (error) return json(200, { ok: false, reason: "unavailable" }, request);
    const claimed = (Array.isArray(claim) ? claim[0] : claim) as { ok?: boolean; reason?: string; user_id?: string; code_verifier?: string } | null;
    if (claimed?.ok !== true) return json(200, { ok: false, reason: claimed?.reason ?? "unknown" }, request);
    const userId = String(claimed.user_id ?? "");
    if (!userId) return json(200, { ok: false, reason: "unknown" }, request);
    if (!code) return json(200, { ok: false, reason: "authorization_missing" }, request);

    const config = await readSupabaseOAuthApp(service);
    if (!config) return json(200, { ok: false, reason: "not_configured" }, request);

    const tokens = await exchangeCodeForTokens(config, code, String(claimed.code_verifier ?? ""));
    if (!tokens) return json(200, { ok: false, reason: "exchange_failed" }, request);

    const { error: saveError } = await service.rpc("suly_supabase_connection_save", {
      p_user_id: userId,
      p_access_token: tokens.accessToken,
      p_refresh_token: tokens.refreshToken,
      p_token_expires_at: tokens.expiresAt,
      p_scope: tokens.scope,
      p_project_refs: tokens.projectRefs,
    });
    if (saveError) {
      console.log(JSON.stringify({ fn: "supabase-connect", stage: "save", error: String(saveError.message ?? "").slice(0, 120) }));
      return json(200, { ok: false, reason: "store_failed" }, request);
    }
    return json(200, { ok: true }, request);
  }

  if (action === "status") {
    const userId = await callerUserId(request);
    if (!userId) return json(401, { ok: false, reason: "unauthorized" }, request);
    // The id comes from the caller's session, never from auth.uid(): this function reads the database
    // as the service role, where auth.uid() is null. The zero-argument status read used auth.uid() and
    // raised 42501 on every call, so the page drew this row as "we could not ask" instead of "not
    // connected". github-connect passes the proved id the same way.
    const { data, error } = await service.rpc("suly_supabase_connection_status", { p_user_id: userId });
    if (error) return json(200, { ok: false, reason: "unavailable" }, request);
    const row = (Array.isArray(data) ? data[0] : data) as { connected?: boolean; scope?: string | null; project_refs?: unknown } | null;
    return json(200, { ok: true, connected: row?.connected === true, scope: row?.scope ?? null, project_refs: row?.project_refs ?? null }, request);
  }

  if (action === "disconnect") {
    const userId = await callerUserId(request);
    if (!userId) return json(401, { ok: false, reason: "unauthorized" }, request);
    // Supabase's OAuth app documentation has no revoke endpoint: the grant ends when the person
    // revokes it in their own account. What we can do honestly is drop our copy, so the tokens we
    // hold stop being usable by us the moment he presses this.
    const { data: marked, error } = await service.rpc("suly_supabase_connection_mark_revoked", { p_user_id: userId });
    if (error) return json(200, { ok: false, reason: "unavailable" }, request);
    return json(200, { ok: true, revoked: marked === true, note: "revoke_in_supabase_dashboard" }, request);
  }

  return json(400, { ok: false, reason: "unknown_action" }, request);
});

// The GitHub connection a person makes on our own domain, with our own app.
//
// POST ?action=start       { token }                                  -> { ok, url }
// POST ?action=callback    { code, state, installation_id? }         -> { ok, login }
// POST ?action=status      { user_id }                               -> { ok, connected, login }
// POST ?action=disconnect  { user_id }                               -> { ok, ... }
//
// `start` redeems a single-use connect token minted for one person and one app, then sends the
// browser to GitHub's own install and authorize screens. `callback` accepts a code only when the
// state that came with it is one we minted, exchanges it server-side, and stores the token in
// Vault. `disconnect` revokes at GitHub first and marks the row revoked only after that worked, so
// the row can never say "revoked" about access that is still live.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { corsHeadersForRequest, handleCorsPreflight } from "../_shared/cors.ts";
import {
  CONNECT_CALLBACK_URL,
  deleteInstallation,
  exchangeCodeForToken,
  readGithubApp,
  readGithubIdentity,
  readInstallationId,
  revokeUserToken,
} from "../_shared/github_app.ts";

const ALLOWED_METHODS = "POST, OPTIONS";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const service = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });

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

type Body = Record<string, unknown>;

async function readBody(request: Request): Promise<Body | null> {
  try {
    const body = await request.json();
    return body && typeof body === "object" ? body as Body : null;
  } catch {
    return null;
  }
}

Deno.serve(async (request: Request) => {
  const preflight = handleCorsPreflight(request);
  if (preflight) return preflight;
  if (request.method !== "POST") return json(405, { ok: false, reason: "method_not_allowed" }, request);

  const action = new URL(request.url).searchParams.get("action") ?? "start";
  const body = await readBody(request);
  if (!body) return json(400, { ok: false, reason: "bad_request" }, request);

  if (action === "start") {
    const token = typeof body.token === "string" ? body.token.trim() : "";
    if (!UUID.test(token)) return json(400, { ok: false, reason: "bad_token" }, request);

    const { data: redeemed, error: redeemError } = await service.rpc("suly_redeem_connect_token", { p_token: token });
    if (redeemError) {
      console.log(JSON.stringify({ fn: "github-connect", stage: "redeem", error: String(redeemError.message ?? "").slice(0, 120) }));
      return json(200, { ok: false, reason: "unavailable" }, request);
    }
    const claim = (redeemed ?? {}) as { ok?: boolean; reason?: string; user_id?: string; app?: string };
    if (claim.ok !== true) return json(200, { ok: false, reason: claim.reason ?? "unknown" }, request);
    if (String(claim.app ?? "") !== "github") return json(200, { ok: false, reason: "unknown_app" }, request);
    const userId = String(claim.user_id ?? "");
    if (!userId) return json(200, { ok: false, reason: "unavailable" }, request);

    const config = await readGithubApp(service);
    if (!config) return json(200, { ok: false, reason: "not_configured" }, request);

    const { data: state, error: stateError } = await service.rpc("suly_github_state_create", { p_kind: "connect", p_user_id: userId });
    if (stateError || typeof state !== "string" || !state.trim()) {
      console.log(JSON.stringify({ fn: "github-connect", stage: "state", error: String(stateError?.message ?? "").slice(0, 120) }));
      return json(200, { ok: false, reason: "unavailable" }, request);
    }

    // The install screen is where he picks the repositories, and with request_oauth_on_install the
    // authorization follows it. Without a slug we can only send him to the authorize screen.
    const url = config.slug
      ? `https://github.com/apps/${encodeURIComponent(config.slug)}/installations/new?state=${encodeURIComponent(state.trim())}`
      : `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(config.clientId)}&redirect_uri=${encodeURIComponent(CONNECT_CALLBACK_URL)}&state=${encodeURIComponent(state.trim())}`;
    return json(200, { ok: true, url }, request);
  }

  if (action === "callback") {
    const code = typeof body.code === "string" ? body.code.trim() : "";
    const state = typeof body.state === "string" ? body.state.trim() : "";
    const installationFromQuery = typeof body.installation_id === "string" ? body.installation_id.trim() : "";
    if (!state) return json(400, { ok: false, reason: "bad_request" }, request);

    const { data: claim, error: claimError } = await service.rpc("suly_github_state_claim", { p_state: state, p_kind: "connect" });
    if (claimError) return json(200, { ok: false, reason: "unavailable" }, request);
    const claimed = (Array.isArray(claim) ? claim[0] : claim) as { ok?: boolean; reason?: string; user_id?: string } | null;
    if (claimed?.ok !== true) return json(200, { ok: false, reason: claimed?.reason ?? "unknown" }, request);
    const userId = String(claimed.user_id ?? "");
    if (!userId) return json(200, { ok: false, reason: "unknown" }, request);
    if (!code) return json(200, { ok: false, reason: "authorization_missing" }, request);

    const config = await readGithubApp(service);
    if (!config) return json(200, { ok: false, reason: "not_configured" }, request);

    const token = await exchangeCodeForToken(config, code);
    if (!token) return json(200, { ok: false, reason: "exchange_failed" }, request);

    const identity = await readGithubIdentity(token.accessToken);
    if (!identity) return json(200, { ok: false, reason: "identity_failed" }, request);

    const installationId = installationFromQuery || (await readInstallationId(token.accessToken)) || null;

    const { error: saveError } = await service.rpc("suly_github_connection_save", {
      p_user_id: userId,
      p_github_user_id: identity.id,
      p_login: identity.login,
      p_access_token: token.accessToken,
      p_refresh_token: token.refreshToken,
      p_token_expires_at: token.expiresAt,
      p_installation_id: installationId,
      p_permissions: {},
    });
    if (saveError) {
      console.log(JSON.stringify({ fn: "github-connect", stage: "save", error: String(saveError.message ?? "").slice(0, 120) }));
      // The token exists at GitHub and we could not keep it: revoke it rather than leave it live.
      await revokeUserToken(config, token.accessToken);
      return json(200, { ok: false, reason: "store_failed" }, request);
    }

    return json(200, { ok: true, login: identity.login, installation_id: installationId }, request);
  }

  if (action === "status") {
    const userId = typeof body.user_id === "string" ? body.user_id.trim() : "";
    if (!UUID.test(userId)) return json(400, { ok: false, reason: "bad_request" }, request);
    const { data, error } = await service.rpc("suly_github_connection_status", { p_user_id: userId });
    if (error) return json(200, { ok: false, reason: "unavailable" }, request);
    const row = (Array.isArray(data) ? data[0] : data) as { connected?: boolean; login?: string; installation_id?: string } | null;
    return json(200, {
      ok: true,
      connected: row?.connected === true,
      login: row?.login ?? null,
      installation_id: row?.installation_id ?? null,
    }, request);
  }

  if (action === "disconnect") {
    const userId = typeof body.user_id === "string" ? body.user_id.trim() : "";
    if (!UUID.test(userId)) return json(400, { ok: false, reason: "bad_request" }, request);

    const config = await readGithubApp(service);
    const { data, error } = await service.rpc("suly_github_connection_read", { p_user_id: userId });
    if (error) return json(200, { ok: false, reason: "unavailable" }, request);
    const row = (Array.isArray(data) ? data[0] : data) as
      { connected?: boolean; access_token?: string; installation_id?: string } | null;
    if (row?.connected !== true || !row.access_token) {
      return json(200, { ok: false, reason: "not_connected" }, request);
    }

    // Order matters: the token is revoked at GitHub before anything here says revoked. If either
    // call fails the row stays active and the answer says so, because access is still live.
    const tokenRevoked = config ? await revokeUserToken(config, row.access_token) : false;
    const installationDeleted = config && row.installation_id
      ? await deleteInstallation(config, row.installation_id)
      : !row.installation_id;

    if (!tokenRevoked || !installationDeleted) {
      return json(200, {
        ok: false,
        reason: "revoke_incomplete",
        user_token_revoked: tokenRevoked,
        installation_deleted: installationDeleted,
      }, request);
    }

    const { data: marked, error: markError } = await service.rpc("suly_github_connection_mark_revoked", { p_user_id: userId });
    if (markError) return json(200, { ok: false, reason: "unavailable" }, request);
    const markedRow = (Array.isArray(marked) ? marked[0] : marked) as { revoked?: boolean } | null;

    return json(200, {
      ok: markedRow?.revoked === true,
      user_token_revoked: tokenRevoked,
      installation_deleted: installationDeleted,
      row_revoked: markedRow?.revoked === true,
    }, request);
  }

  return json(400, { ok: false, reason: "unknown_action" }, request);
});

// The GitHub connection a person makes on our own domain, with our own app.
//
// POST ?action=start       { token }                                  -> { ok, url }
// POST ?action=start_self  (no body)                                  -> { ok, url }
// POST ?action=callback    { code, state, installation_id? }         -> { ok, login }
// POST ?action=status      (no body)                                  -> { ok, connected, login }
// POST ?action=scope       (no body)                                  -> { ok, selection, repositories }
// POST ?action=app         (no body)                                  -> { ok, declared, events }
// POST ?action=app_fix     (no body)                                  -> { ok, declared, events }
// POST ?action=installation (no body)                                 -> { ok, installation }
// POST ?action=probe { owner, repo, path }                            -> { ok, status, bytes, sha, accepted }
// POST ?action=disconnect  (no body)                                  -> { ok, ... }
//
// `start` redeems a single-use connect token minted for one person and one app, then sends the
// browser to GitHub's own install and authorize screens. `start_self` is the same start for a page
// that already holds the person's own session: the token exists because a message has no session to
// carry, and a caller who has one does not need it. `callback` accepts a code only when the state
// that came with it is one we minted, exchanges it server-side, and stores the token in Vault.
// `disconnect` revokes at GitHub first and marks the row revoked only after that worked, so the row
// can never say "revoked" about access that is still live.
//
// `start_self`, `status` and `disconnect` read the person from the caller's own Authorization
// header. They never read a user id from the body: an id in the body is chosen by whoever is
// calling, and the project's publishable key is itself a valid JWT, so a body-supplied id is an
// unauthenticated claim to be someone else. Before this, `status` answered for any user id handed
// to it and `disconnect` would revoke a stranger's connection.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { corsHeadersForRequest, handleCorsPreflight } from "../_shared/cors.ts";
import {
  CONNECT_CALLBACK_URL,
  deleteInstallation,
  exchangeCodeForToken,
  listInstallationRepositories,
  createInstallationToken,
  readAppInstallation,
  readAppPermissions,
  readGithubApp,
  setAppPermissions,
  readGithubIdentity,
  readInstallationId,
  revokeUserToken,
  type InstallationRepository,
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

/**
 * The person making this request, from their own token. Null means the caller is not a signed-in
 * person - the publishable key is a JWT too, so it passes the gateway and fails here, which is the
 * point of checking here.
 */
async function callerUserId(request: Request): Promise<string | null> {
  const userJwt = request.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!userJwt) return null;
  const { data, error } = await service.auth.getUser(userJwt);
  if (error) return null;
  const id = data?.user?.id;
  return typeof id === "string" && UUID.test(id) ? id : null;
}

/** Where the browser goes for this person: the install screen, or the authorize screen without a slug. */
async function beginConnect(userId: string): Promise<{ ok: true; url: string } | { ok: false; reason: string }> {
  const config = await readGithubApp(service);
  if (!config) return { ok: false, reason: "not_configured" };

  const { data: state, error: stateError } = await service.rpc("suly_github_state_create", { p_kind: "connect", p_user_id: userId });
  if (stateError || typeof state !== "string" || !state.trim()) {
    console.log(JSON.stringify({ fn: "github-connect", stage: "state", error: String(stateError?.message ?? "").slice(0, 120) }));
    return { ok: false, reason: "unavailable" };
  }

  const url = config.slug
    ? `https://github.com/apps/${encodeURIComponent(config.slug)}/installations/new?state=${encodeURIComponent(state.trim())}`
    : `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(config.clientId)}&redirect_uri=${encodeURIComponent(CONNECT_CALLBACK_URL)}&state=${encodeURIComponent(state.trim())}`;
  return { ok: true, url };
}

Deno.serve(async (request: Request) => {
  const preflight = handleCorsPreflight(request);
  if (preflight) return preflight;
  if (request.method !== "POST") return json(405, { ok: false, reason: "method_not_allowed" }, request);

  const action = new URL(request.url).searchParams.get("action") ?? "start";
  // The actions that identify the caller by token read nothing from the body, so an empty one is
  // not an error for them; a body that is present but unreadable still is.
  const bodyless = action === "start_self" || action === "status" || action === "disconnect" || action === "scope"
    || action === "app" || action === "app_fix" || action === "installation" || action === "probe";
  const parsed = await readBody(request);
  if (!parsed && !bodyless) return json(400, { ok: false, reason: "bad_request" }, request);
  const body: Body = parsed ?? {};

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

    // The install screen is where he picks the repositories, and with request_oauth_on_install the
    // authorization follows it. Without a slug we can only send him to the authorize screen.
    const started = await beginConnect(userId);
    return json(200, started, request);
  }

  // The same start for a page that holds the person's own session. No token is minted: the token
  // exists so a message can carry a credential a page already has, and the state row this creates
  // is already bound to the user id and spent once.
  if (action === "start_self") {
    const userId = await callerUserId(request);
    if (!userId) return json(401, { ok: false, reason: "unauthorized" }, request);
    const started = await beginConnect(userId);
    return json(200, started, request);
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
    const userId = await callerUserId(request);
    if (!userId) return json(401, { ok: false, reason: "unauthorized" }, request);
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

  // What the app can actually reach, from GitHub. This is the one route any other surface should
  // read an access claim from: the row we store says "connected" and nothing about repositories, so
  // a caller that answers "you have access to X" any other way is guessing.
  if (action === "scope") {
    const userId = await callerUserId(request);
    if (!userId) return json(401, { ok: false, reason: "unauthorized" }, request);

    const { data: row, error: rowError } = await service.rpc("suly_github_connection_read", { p_user_id: userId });
    if (rowError) return json(200, { ok: false, reason: "unavailable" }, request);
    const connection = (Array.isArray(row) ? row[0] : row) as { connected?: boolean; installation_id?: string | null } | null;
    if (connection?.connected !== true) return json(200, { ok: false, reason: "not_connected" }, request);
    const installationId = typeof connection.installation_id === "string" ? connection.installation_id : "";
    if (!installationId) return json(200, { ok: false, reason: "no_installation" }, request);

    const config = await readGithubApp(service);
    if (!config) return json(200, { ok: false, reason: "not_configured" }, request);

    const scope = await listInstallationRepositories(config, installationId);
    if (!scope) return json(200, { ok: false, reason: "request_failed" }, request);

    const level = (permissions: InstallationRepository["permissions"]): string =>
      permissions.admin ? "admin"
        : permissions.maintain ? "maintain"
          : permissions.push ? "write"
            : permissions.triage ? "triage"
              : permissions.pull ? "read"
                : "none";

    return json(200, {
      ok: true,
      selection: scope.selection,
      repositories: scope.repositories.map((repository) => ({
        full_name: repository.fullName,
        private: repository.private,
        level: level(repository.permissions),
        permissions: repository.permissions,
      })),
    }, request);
  }

  // What the app registration itself declares, and the repair for an app that declares nothing.
  // The installation can never hold more than this, so this is the answer to "why is the grant
  // empty" that does not depend on the owner's session or on his two-factor state.
  if (action === "app" || action === "app_fix") {
    const userId = await callerUserId(request);
    if (!userId) return json(401, { ok: false, reason: "unauthorized" }, request);

    const config = await readGithubApp(service);
    if (!config) return json(200, { ok: false, reason: "not_configured" }, request);

    const app = action === "app_fix"
      ? await setAppPermissions(config)
      : await readAppPermissions(config);
    if (!app) return json(200, { ok: false, reason: "request_failed" }, request);

    return json(200, {
      ok: true,
      name: app.name,
      slug: app.slug,
      app_id: app.id,
      declared: app.declared,
      events: app.events,
      applied: action === "app_fix" ? Object.keys(app.declared).length > 0 : undefined,
    }, request);
  }

  // The installation's own record, signed as the app. ?action=scope answers what the installation
  // token can reach; this answers what GitHub thinks the installation was granted, and the two
  // disagreeing is what a permissions update nobody accepted looks like.
  if (action === "installation") {
    const userId = await callerUserId(request);
    if (!userId) return json(401, { ok: false, reason: "unauthorized" }, request);

    const config = await readGithubApp(service);
    if (!config) return json(200, { ok: false, reason: "not_configured" }, request);

    const { data: row, error: rowError } = await service.rpc("suly_github_connection_read", { p_user_id: userId });
    if (rowError) return json(200, { ok: false, reason: "unavailable" }, request);
    const connection = (Array.isArray(row) ? row[0] : row) as { connected?: boolean; installation_id?: string | null } | null;
    if (connection?.connected !== true) return json(200, { ok: false, reason: "not_connected" }, request);
    const installationId = typeof connection.installation_id === "string" ? connection.installation_id : "";
    if (!installationId) return json(200, { ok: false, reason: "no_installation" }, request);

    const installation = await readAppInstallation(config, installationId);
    if (!installation) return json(200, { ok: false, reason: "request_failed" }, request);

    return json(200, { ok: true, installation }, request);
  }

  // The one read that settles a contradiction: does the installation token actually read a file.
  // The installation object can say contents:write while the repository list says pull:false, and no
  // amount of reading those two answers which one GitHub will act on. A real contents read answers
  // it, and `x-accepted-github-permissions` on that response names the grant GitHub accepted.
  if (action === "probe") {
    const userId = await callerUserId(request);
    if (!userId) return json(401, { ok: false, reason: "unauthorized" }, request);

    const owner = typeof body.owner === "string" ? body.owner.trim() : "";
    const repo = typeof body.repo === "string" ? body.repo.trim() : "";
    const path = typeof body.path === "string" && body.path.trim() ? body.path.trim() : "";
    if (!owner || !repo) return json(400, { ok: false, reason: "bad_request" }, request);

    const config = await readGithubApp(service);
    if (!config) return json(200, { ok: false, reason: "not_configured" }, request);
    const { data: row, error: rowError } = await service.rpc("suly_github_connection_read", { p_user_id: userId });
    if (rowError) return json(200, { ok: false, reason: "unavailable" }, request);
    const connection = (Array.isArray(row) ? row[0] : row) as { connected?: boolean; installation_id?: string | null } | null;
    if (connection?.connected !== true) return json(200, { ok: false, reason: "not_connected" }, request);
    const installationId = typeof connection.installation_id === "string" ? connection.installation_id : "";
    if (!installationId) return json(200, { ok: false, reason: "no_installation" }, request);

    const token = await createInstallationToken(config, installationId);
    if (!token) return json(200, { ok: false, reason: "token_failed" }, request);

    const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${path}`;
    const response = await fetch(url, {
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token.token}`,
        "x-github-api-version": "2022-11-28",
      },
    });
    const body_ = await response.json().catch(() => null) as Record<string, unknown> | null;
    return json(200, {
      ok: response.ok,
      status: response.status,
      accepted: response.headers.get("x-accepted-github-permissions") ?? null,
      message: response.ok ? null : (body_ && typeof body_.message === "string" ? body_.message : null),
      name: body_ && typeof body_.name === "string" ? body_.name : null,
      size: body_ && typeof body_.size === "number" ? body_.size : null,
      sha: body_ && typeof body_.sha === "string" ? body_.sha : null,
      content: body_ && typeof body_.content === "string" ? body_.content.replace(/\s+/g, "").slice(0, 240) : null,
      encoding: body_ && typeof body_.encoding === "string" ? body_.encoding : null,
    }, request);
  }

  if (action === "disconnect") {
    const userId = await callerUserId(request);
    if (!userId) return json(401, { ok: false, reason: "unauthorized" }, request);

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

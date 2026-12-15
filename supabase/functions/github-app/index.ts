// The one-time registration of our own GitHub App, and nothing else.
//
// POST ?action=start   -> { ok, state, manifest, action_url }        owner only
// POST ?action=finish  -> { ok, slug, app_id, install_url }          owner only, body: { code, state }
// POST ?action=status  -> { ok, configured, slug }                   open: it reveals nothing secret
// POST ?action=whoami  -> { ok, allowed, reason }                     a caller's own gate result
//
// The setup page POSTs the manifest to github.com/settings/apps/new. GitHub sends a one-hour code to
// our redirect URL, this function exchanges it at /app-manifests/{code}/conversions, and the client
// secret and private key go straight into Supabase Vault. They are never returned, logged or sent to
// a browser.
//
// Registration is closed twice over. The caller must present the owner's own session token, and once
// an app is registered both endpoints refuse instead of replacing it. The second rule is the one that
// keeps the product's app from changing hands after a single bypass.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { corsHeadersForRequest, handleCorsPreflight } from "../_shared/cors.ts";
import { appManifest, convertManifest, readGithubApp } from "../_shared/github_app.ts";
import { type RegistrationAction, registrationGate } from "../_shared/github_app_owner.ts";
import { PLATFORM_OWNER_USER_ID } from "../_shared/owner.ts";

const ALLOWED_METHODS = "POST, OPTIONS";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const service = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });

/** The product owner. Registration is his to run once; nobody else's session opens it. */


const json = (status: number, body: Record<string, unknown>, request: Request): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...corsHeadersForRequest(request, "", ALLOWED_METHODS),
    },
  });

/** The user id behind the caller's bearer token, and whether that profile is admitted. */
async function readCaller(request: Request): Promise<{ userId: string | null; admitted: boolean }> {
  const header = request.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (!token) return { userId: null, admitted: false };
  const { data, error } = await service.auth.getUser(token);
  if (error || !data?.user?.id) return { userId: null, admitted: false };
  const userId = data.user.id;
  const { data: profile } = await service
    .from("suly_profiles")
    .select("admitted_at, is_banned")
    .eq("id", userId)
    .maybeSingle();
  const admitted = Boolean(profile && profile.admitted_at && profile.is_banned !== true);
  return { userId, admitted };
}

Deno.serve(async (request: Request) => {
  const preflight = handleCorsPreflight(request);
  if (preflight) return preflight;
  if (request.method !== "POST") return json(405, { ok: false, reason: "method_not_allowed" }, request);

  const requested = new URL(request.url).searchParams.get("action") ?? "start";
  const action = requested as RegistrationAction;

  if (requested === "status") {
    const config = await readGithubApp(service);
    return json(200, { ok: true, configured: config !== null, slug: config?.slug ?? null }, request);
  }

  // A caller's own result, so the owner can confirm in one call that the gate recognises him and
  // not merely that someone is signed in. It answers about the caller only: no id, no secret, and
  // nothing about anyone else.
  if (requested === "whoami") {
    const configured = (await readGithubApp(service)) !== null;
    const caller = await readCaller(request);
    const decision = registrationGate("start", {
      configured,
      ownerUserId: PLATFORM_OWNER_USER_ID,
      callerUserId: caller.userId,
      callerAdmitted: caller.admitted,
    });
    return json(200, {
      ok: true,
      // The identity part is reported on its own, so it can be checked even now that an app is
      // registered and the full gate answers already_configured for everyone.
      owner: caller.userId !== null && caller.userId === PLATFORM_OWNER_USER_ID,
      admitted: caller.admitted,
      signed_in: caller.userId !== null,
      configured,
      allowed: decision.allowed,
      reason: decision.allowed ? null : decision.reason,
    }, request);
  }

  if (action !== "start" && action !== "finish") {
    return json(400, { ok: false, reason: "unknown_action" }, request);
  }

  const configured = (await readGithubApp(service)) !== null;
  const caller = await readCaller(request);
  const decision = registrationGate(action, {
    configured,
    ownerUserId: PLATFORM_OWNER_USER_ID,
    callerUserId: caller.userId,
    callerAdmitted: caller.admitted,
  });
  if (!decision.allowed) {
    // Refusals are logged with the reason only: no token, no user id, no code.
    console.log(JSON.stringify({ fn: "github-app", stage: action, refused: decision.reason }));
    const status = decision.reason === "already_configured" ? 409 : 403;
    return json(status, { ok: false, reason: decision.reason }, request);
  }

  if (action === "start") {
    const { data, error } = await service.rpc("suly_github_state_create", {
      p_kind: "app_manifest",
      p_user_id: decision.userId,
    });
    if (error || typeof data !== "string" || !data.trim()) {
      console.log(JSON.stringify({ fn: "github-app", stage: "state", error: String(error?.message ?? "").slice(0, 120) }));
      return json(200, { ok: false, reason: "unavailable" }, request);
    }
    const state = data.trim();
    return json(200, {
      ok: true,
      state,
      manifest: appManifest(),
      action_url: `https://github.com/settings/apps/new?state=${encodeURIComponent(state)}`,
    }, request);
  }

  let code = "";
  let state = "";
  try {
    const body = await request.json();
    code = typeof body?.code === "string" ? body.code.trim() : "";
    state = typeof body?.state === "string" ? body.state.trim() : "";
  } catch {
    return json(400, { ok: false, reason: "bad_request" }, request);
  }
  if (!code || !state) return json(400, { ok: false, reason: "bad_request" }, request);

  const { data: claim, error: claimError } = await service.rpc("suly_github_state_claim", { p_state: state, p_kind: "app_manifest" });
  if (claimError) return json(200, { ok: false, reason: "unavailable" }, request);
  const claimed = (Array.isArray(claim) ? claim[0] : claim) as { ok?: boolean; reason?: string } | null;
  if (claimed?.ok !== true) return json(200, { ok: false, reason: claimed?.reason ?? "unknown" }, request);

  const converted = await convertManifest(code);
  if (!converted) return json(200, { ok: false, reason: "exchange_failed" }, request);

  const { error: storeError } = await service.rpc("suly_github_app_store", {
    p_app_id: converted.appId,
    p_slug: converted.slug,
    p_client_id: converted.clientId,
    p_client_secret: converted.clientSecret,
    p_private_key: converted.privateKey,
    p_webhook_secret: converted.webhookSecret,
    p_registered_by: decision.userId,
  });
  if (storeError) {
    // The store refuses a different app once one is registered; that refusal is a 409, not a 500.
    const message = String(storeError.message ?? "");
    const refused = message.includes("already registered");
    console.log(JSON.stringify({ fn: "github-app", stage: "store", refused, error: message.slice(0, 120) }));
    return json(refused ? 409 : 200, { ok: false, reason: refused ? "already_registered" : "store_failed" }, request);
  }

  return json(200, {
    ok: true,
    app_id: converted.appId,
    slug: converted.slug,
    install_url: converted.slug ? `https://github.com/apps/${converted.slug}/installations/new` : null,
  }, request);
});

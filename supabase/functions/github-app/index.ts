// The one-time registration of our own GitHub App, and nothing else.
//
// POST ?action=start   -> { ok, state, manifest, action_url }
// POST ?action=finish  -> { ok, slug, app_id, install_url }   body: { code, state }
// POST ?action=status  -> { ok, configured, slug }
//
// The setup page POSTs the manifest to github.com/settings/apps/new. GitHub sends a one-hour code to
// our redirect URL, this function exchanges it at /app-manifests/{code}/conversions, and the client
// secret and private key go straight into Supabase Vault. They are never returned, logged or sent to
// a browser.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { corsHeadersForRequest, handleCorsPreflight } from "../_shared/cors.ts";
import { appManifest, convertManifest, readGithubApp } from "../_shared/github_app.ts";

const ALLOWED_METHODS = "POST, OPTIONS";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const service = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const json = (status: number, body: Record<string, unknown>, request: Request): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...corsHeadersForRequest(request, "", ALLOWED_METHODS),
    },
  });

Deno.serve(async (request: Request) => {
  const preflight = handleCorsPreflight(request);
  if (preflight) return preflight;
  if (request.method !== "POST") return json(405, { ok: false, reason: "method_not_allowed" }, request);

  const action = new URL(request.url).searchParams.get("action") ?? "start";

  if (action === "status") {
    const config = await readGithubApp(service);
    return json(200, { ok: true, configured: config !== null, slug: config?.slug ?? null }, request);
  }

  if (action === "start") {
    const { data, error } = await service.rpc("suly_github_state_create", { p_kind: "app_manifest", p_user_id: null });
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

  if (action === "finish") {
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
      p_registered_by: null,
    });
    if (storeError) {
      console.log(JSON.stringify({ fn: "github-app", stage: "store", error: String(storeError.message ?? "").slice(0, 120) }));
      return json(200, { ok: false, reason: "store_failed" }, request);
    }

    return json(200, {
      ok: true,
      app_id: converted.appId,
      slug: converted.slug,
      install_url: converted.slug ? `https://github.com/apps/${converted.slug}/installations/new` : null,
    }, request);
  }

  return json(400, { ok: false, reason: "unknown_action" }, request);
});

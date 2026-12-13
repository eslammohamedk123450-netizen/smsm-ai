// POST /functions/v1/connect-exchange { token } -> { ok, url } or { ok: false, reason }
//
// The page at solina.suly.cloud/connect/<app>?t=<token> calls this and redirects to whatever URL it
// gets back. That is the whole reason this exists: the person taps our domain, and the vendor's
// domain appears only in the redirect the page performs, never in the message he received.
//
// The token is minted by the bot for one user and one app, lives ten minutes, and is marked used in
// the same statement that reads it (suly_redeem_connect_token). A forwarded link, a second tap or an
// expired one all come back as ok: false with a reason the page can say out loud - and no vendor URL
// is ever produced for them.

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { handleCorsPreflight, corsHeadersForRequest } from "../_shared/cors.ts";
import { createComposioConnectLink, type ComposioToolkitKey } from "../_shared/composio.ts";
import { CONNECT_DONE_URL } from "../_shared/connect_link.ts";

const ALLOWED_METHODS = "POST, OPTIONS";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const service = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });

/** The apps a link may be minted for. An app that is not here has no page and no exchange.
 *
 * GitHub is absent on purpose. Its connection is our own GitHub App: the page at
 * /connect/github/ calls `github-connect`, which sends the browser to GitHub's install screen and
 * stores the token in our vault. Minting a vendor link for GitHub here could only produce a
 * connection the github skills would never read. */
const APPS: Record<string, ComposioToolkitKey> = {
  gmail: "gmail",
  googledrive: "googledrive",
  googlecalendar: "googlecalendar",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const json = (status: number, body: Record<string, unknown>, request: Request): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...corsHeadersForRequest(request, "", ALLOWED_METHODS) },
  });

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return handleCorsPreflight(request);
  if (request.method !== "POST") return json(405, { ok: false, reason: "method_not_allowed" }, request);

  let token = "";
  try {
    const body = await request.json();
    token = typeof body?.token === "string" ? body.token.trim() : "";
  } catch {
    return json(400, { ok: false, reason: "bad_request" }, request);
  }
  if (!UUID.test(token)) return json(400, { ok: false, reason: "bad_token" }, request);

  const { data: redeemed, error: redeemError } = await service.rpc("suly_redeem_connect_token", { p_token: token });
  if (redeemError) {
    console.log(JSON.stringify({ fn: "connect-exchange", stage: "redeem", error: String(redeemError.message ?? "").slice(0, 120) }));
    return json(200, { ok: false, reason: "unavailable" }, request);
  }
  const claim = (redeemed ?? {}) as { ok?: boolean; reason?: string; user_id?: string; app?: string };
  if (claim.ok !== true) {
    // The token itself is never logged: it is a one-time credential even after it is spent.
    return json(200, { ok: false, reason: claim.reason ?? "unknown" }, request);
  }

  const app = APPS[String(claim.app ?? "").toLowerCase()];
  if (!app) return json(200, { ok: false, reason: "unknown_app" }, request);

  const { data: apiKeyRow, error: keyError } = await service.rpc("suly_service_get_composio_api_key");
  const apiKey = typeof apiKeyRow === "string" ? apiKeyRow.trim() : "";
  if (keyError || !apiKey) {
    console.log(JSON.stringify({ fn: "connect-exchange", stage: "api_key", app }));
    return json(200, { ok: false, reason: "unavailable" }, request);
  }

  try {
    const { redirectUrl } = await createComposioConnectLink(apiKey, app, String(claim.user_id ?? ""), CONNECT_DONE_URL);
    const parsed = new URL(redirectUrl);
    if (parsed.protocol !== "https:") return json(200, { ok: false, reason: "unavailable" }, request);
    return json(200, { ok: true, url: parsed.toString() }, request);
  } catch {
    console.log(JSON.stringify({ fn: "connect-exchange", stage: "link", app }));
    return json(200, { ok: false, reason: "unavailable" }, request);
  }
});

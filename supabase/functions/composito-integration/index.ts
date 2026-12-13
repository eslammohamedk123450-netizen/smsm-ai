import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { handleCorsPreflight, withCors } from "../_shared/cors.ts";
import {
  COMPOSIO_RETIRED_TOOLKITS,
  COMPOSIO_TOOLKITS,
  createComposioConnectLink,
  disconnectComposioAccount,
  isComposioAccountActive,
  listComposioAccounts,
  parseComposioToolkit,
  publicAccountSummary,
  readComposioApiKey,
  runComposioReadOnlyTask,
  detectComposioToolkitRequest,
} from "../_shared/composio.ts";
import { readGithubConnectionState } from "../_shared/github_app.ts";

const corsHeaders = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : {};
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}

async function handleCompositoIntegrationRequest(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const userJwt = req.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!supabaseUrl || !serviceRoleKey) return jsonResponse({ error: "Server database configuration is incomplete." }, 500);
  if (!userJwt) return jsonResponse({ error: "Authentication required." }, 401);

  // Use service_role for the server-only Vault RPC, but validate the caller's
  // access token explicitly so the function remains user-scoped.
  const supabase = createClient(
    supabaseUrl,
    serviceRoleKey,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { data: { user }, error: authError } = await supabase.auth.getUser(userJwt);
  if (authError || !user) return jsonResponse({ error: "Authentication required." }, 401);

  let body: JsonRecord;
  try { body = asRecord(await req.json()); } catch { return jsonResponse({ error: "Invalid JSON body." }, 400); }

  const action = typeof body.action === "string" ? body.action : "";

  // GitHub is our own app and never the vendor's. This endpoint stays the transport for the three
  // Google toolkits; a github request here would mint a connection the github skills never read,
  // so it is refused by name rather than answered with a state that belongs to another app.
  if (typeof body.toolkit === "string" && COMPOSIO_RETIRED_TOOLKITS.has(body.toolkit.trim().toLowerCase())) {
    return jsonResponse({ error: "GitHub is connected through our own app, not this service.", error_code: "own_app" }, 422);
  }

  try {
    const apiKey = await readComposioApiKey(supabase);

    if (action === "status") {
      const accounts = await listComposioAccounts(apiKey, user.id);
      const byToolkit: Record<string, JsonRecord | null> = {};
      for (const key of Object.keys(COMPOSIO_TOOLKITS) as (keyof typeof COMPOSIO_TOOLKITS)[]) {
        // GitHub's state is not the vendor's to report: the page reads it from github-connect.
        if (COMPOSIO_RETIRED_TOOLKITS.has(key)) continue;
        const match = accounts
          .filter((account) => String(asRecord(account.toolkit).slug ?? account.appName ?? "").toLowerCase() === COMPOSIO_TOOLKITS[key].slug)
          .sort((a, b) => String(b.updated_at ?? "").localeCompare(String(a.updated_at ?? "")))[0] ?? null;
        byToolkit[key] = match ? { ...publicAccountSummary(match), connected: isComposioAccountActive(match) } : { connected: false };
      }
      return jsonResponse({ action, user_id: user.id, service_ready: true, toolkits: byToolkit });
    }

    if (action === "preflight") {
      const task = typeof body.task === "string" ? body.task.trim() : "";
      if (!task || task.length > 50000) return jsonResponse({ error: "A task description of 1 to 50000 characters is required." }, 422);
      const request = detectComposioToolkitRequest(task);
      if (!request) return jsonResponse({ action, required: false });
      // GitHub is answered by the github skills on our own app's token. Nothing here can prepare a
      // vendor connection for it, so the answer is the skills path and the real state from our store.
      if (request.toolkit === "github") {
        const github = await readGithubConnectionState(supabase, user.id);
        return jsonResponse({
          action,
          required: false,
          toolkit: request.toolkit,
          intent: request.intent,
          connected: github ? github.connected : null,
          skills_path: "github",
        });
      }
      // Calendar runs through the named calendar skills on the person's own connected account, not
      // through the natural-language connector, so no connector approval flow applies to it. The
      // account state is still reported so a client can prompt a connect.
      if (request.toolkit === "googlecalendar") {
        const calendarAccounts = await listComposioAccounts(apiKey, user.id, request.toolkit);
        const calendarAccount = calendarAccounts
          .sort((a, b) => String(b.updated_at ?? "").localeCompare(String(a.updated_at ?? "")))[0] ?? null;
        return jsonResponse({
          action,
          required: false,
          toolkit: request.toolkit,
          intent: request.intent,
          connected: calendarAccount ? isComposioAccountActive(calendarAccount) : false,
          skills_path: "calendar",
        });
      }
      const accounts = await listComposioAccounts(apiKey, user.id, request.toolkit);
      const account = accounts
        .sort((a, b) => String(b.updated_at ?? "").localeCompare(String(a.updated_at ?? "")))[0] ?? null;
      const accountExists = Boolean(account);
      const disabled = account?.is_disabled === true;
      const connected = account ? isComposioAccountActive(account) : false;
      return jsonResponse({
        action,
        required: true,
        toolkit: request.toolkit,
        intent: request.intent,
        connected,
        account_exists: accountExists,
        disabled,
        status: account && typeof account.status === "string" ? account.status : null,
      });
    }

    if (action === "connect") {
      const toolkit = parseComposioToolkit(body.toolkit);
      if (!toolkit) return jsonResponse({ error: "Unsupported toolkit." }, 422);
      const link = await createComposioConnectLink(apiKey, toolkit, user.id);
      return jsonResponse({ action, toolkit, redirect_url: link.redirectUrl, connected_account_id: link.connectedAccountId });
    }

    if (action === "disconnect") {
      const toolkit = parseComposioToolkit(body.toolkit);
      const accountId = typeof body.account_id === "string" ? body.account_id.trim() : "";
      if (!toolkit) return jsonResponse({ error: "Unsupported toolkit." }, 422);
      if (!accountId || accountId.length > 200) return jsonResponse({ error: "A valid connected account ID is required." }, 422);
      await disconnectComposioAccount(apiKey, user.id, toolkit, accountId);
      // Verify the provider no longer reports this account as active before
      // telling the client that disconnect completed. This prevents a stale
      // or partially accepted revoke from looking like a successful logout.
      const remainingAccounts = await listComposioAccounts(apiKey, user.id, toolkit);
      const remaining = remainingAccounts.find((account) => account.id === accountId);
      if (remaining?.status === "ACTIVE" && remaining.is_disabled !== true) {
        return jsonResponse({
          error: "The provider still reports this connected account as active. Refresh the integrations page and try again.",
          error_code: "disconnect_not_confirmed",
        }, 502);
      }
      return jsonResponse({ action, toolkit, disconnected: true });
    }

    if (action === "read") {
      const toolkit = parseComposioToolkit(body.toolkit);
      if (!toolkit) return jsonResponse({ error: "Unsupported toolkit." }, 422);
      const task = typeof body.task === "string" ? body.task.trim() : "";
      if (task.length < 3 || task.length > 1500) return jsonResponse({ error: "A task description between 3 and 1500 characters is required." }, 422);
      const outcome = await runComposioReadOnlyTask(apiKey, user.id, toolkit, task);
      if ("unavailable" in outcome) {
        return jsonResponse({ action, toolkit, available: false, reason: outcome.unavailable });
      }
      return jsonResponse({ action, toolkit, available: true, tool_slug: outcome.toolSlug, data: outcome.result });
    }

    return jsonResponse({ error: "Unsupported action." }, 422);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    console.error("composito-integration failed:", message);
    // composio.ts deliberately never includes upstream response bodies, so its
    // operational messages are safe to return and let the client distinguish
    // configuration, account-state, and provider failures.
    const safeMessage = message.length <= 240 ? message : "The connected-apps service could not complete this request.";
    return jsonResponse({ error: safeMessage, error_code: "integration_operation_failed" }, 502);
  }
}

Deno.serve(async (request: Request) => {
  const configuredOrigins = Deno.env.get("WEB_CORS_ORIGIN") ?? "";
  const preflight = handleCorsPreflight(request, configuredOrigins);
  if (preflight) return preflight;
  let response: Response;
  try {
    response = await handleCompositoIntegrationRequest(request);
  } catch {
    response = jsonResponse({ error: "The connected-apps service could not complete this request." }, 500);
  }
  return withCors(request, response, configuredOrigins);
});

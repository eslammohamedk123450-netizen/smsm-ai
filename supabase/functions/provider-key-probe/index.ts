import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { handleCorsPreflight, withCors } from "../_shared/cors.ts";
import {
  classifyProbeAnswer,
  KEY_STATUS_FOR_KIND,
  probeRequestFor,
  redactSecrets,
} from "../_shared/provider_key_rotation.ts";

// One cheap call per key, on a schedule: the provider's model list. No tokens, no
// conversation, the same request for every key of a provider. A valid list keeps
// the key live; quota, auth, rate limit or a malformed answer cools it down and
// moves every model pointer that sits on it to the next key assigned to that model.
//
// The key value is read from Vault through a service-role function and is never
// put in a log line, an event row or a response body.

const corsHeaders = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-suly-provider-key-probe-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const PROBE_TIMEOUT_MS = 8_000;
const SCHEDULED_CONCURRENCY = 4;
/** A key probed this recently is not probed again by another scheduled run. */
const PROBE_FRESHNESS_MS = 25 * 60_000;

type KeyRow = {
  provider_id: number;
  provider_name: string;
  provider_type: string;
  base_url: string | null;
  provider_enabled: boolean;
  key_id: string;
  label: string;
  models: string[] | null;
  priority: number;
  status: string;
  cooldown_until: string | null;
  consecutive_failures: number;
  last_probe_at: string | null;
  last_probe_status: string | null;
};

type KeyOutcome = "ok" | "switched" | "recorded" | "skipped" | "error";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/** Constant-time-ish comparison, so a wrong token cannot be timed byte by byte. */
function isSafeEqual(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i += 1) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

async function authorizeRequest(
  request: Request,
  supabaseUrl: string,
  anonKey: string,
  serviceClient: SupabaseClient,
): Promise<{ mode: "scheduled" | "manual" } | { response: Response }> {
  const scheduledSecret = request.headers.get("x-suly-provider-key-probe-secret");
  if (scheduledSecret) {
    const { data: expected, error } = await serviceClient.rpc("suly_service_get_provider_key_probe_token");
    if (error || typeof expected !== "string" || !isSafeEqual(scheduledSecret, expected)) {
      return { response: jsonResponse({ error: "Unauthorized." }, 401) };
    }
    return { mode: "scheduled" };
  }

  const authorization = request.headers.get("Authorization") ?? "";
  if (!authorization.toLowerCase().startsWith("bearer ")) {
    return { response: jsonResponse({ error: "Authentication required." }, 401) };
  }
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userResult, error: userError } = await userClient.auth.getUser();
  if (userError || !userResult.user) return { response: jsonResponse({ error: "Authentication required." }, 401) };
  const { data: isAdmin, error: adminError } = await userClient.rpc("suly_is_admin");
  if (adminError || isAdmin !== true) return { response: jsonResponse({ error: "Administrator access required." }, 403) };
  return { mode: "manual" };
}

async function getKeySecret(serviceClient: SupabaseClient, keyId: string): Promise<string | null> {
  const { data, error } = await serviceClient.rpc("suly_service_get_provider_key_secret", { p_key_id: keyId });
  return !error && typeof data === "string" && data.length > 0 ? data : null;
}

async function probeKey(
  key: KeyRow,
  apiKey: string,
): Promise<{ status: number | null; body: string; timedOut: boolean; latencyMs: number }> {
  const request = probeRequestFor(key.provider_type, key.base_url ?? "", apiKey);
  if (!request) {
    return { status: null, body: "provider_url_invalid", timedOut: false, latencyMs: 0 };
  }
  const startedAt = Date.now();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      signal: controller.signal,
      redirect: "error",
    });
    // The whole body, because a model list is JSON and a JSON document cut at 2000
    // characters does not parse. That truncation is what marked ten healthy keys
    // unhealthy: OpenRouter, Gemini, Groq and TokenHarbor all list more models than that
    // in one answer, Agnes lists few, and only Agnes came back "ok". The cap below is a
    // memory guard, not a parse boundary, and nothing is stored from it.
    const body = (await response.text().catch(() => "")).slice(0, 2_000_000);
    return { status: response.status, body, timedOut: false, latencyMs: Date.now() - startedAt };
  } catch (error) {
    const timedOut = controller.signal.aborted || (error instanceof Error && error.name === "AbortError");
    return {
      status: null,
      body: redactSecrets(timedOut ? "probe_timeout" : `provider_unreachable: ${error instanceof Error ? error.message : String(error)}`),
      timedOut,
      latencyMs: Date.now() - startedAt,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

async function probeOneKey(serviceClient: SupabaseClient, key: KeyRow): Promise<KeyOutcome> {
  const apiKey = await getKeySecret(serviceClient, key.key_id);
  if (!apiKey) {
    // A key whose secret is gone cannot be judged by probing; it is recorded and
    // left alone so an admin sees it instead of a chain silently shrinking.
    await serviceClient.rpc("suly_service_record_provider_key_probe", {
      p_key_id: key.key_id,
      p_status: "unhealthy",
      p_code: "credential_unavailable",
      p_detail: "The key value is missing from the vault.",
      p_latency_ms: 0,
      p_model_count: 0,
      p_switches: false,
      p_cooldown_seconds: 0,
    });
    return "recorded";
  }

  const answer = await probeKey(key, apiKey);
  const verdict = classifyProbeAnswer({
    httpStatus: answer.status,
    body: answer.body,
    timedOut: answer.timedOut,
    repeatCount: Math.max(0, Number(key.consecutive_failures) || 0),
    knownSecrets: [apiKey],
  });

  // A configuration answer (API disabled, wrong endpoint) says nothing about the
  // key, so the key keeps whatever status it had; the probe is still recorded.
  // An answer that says nothing about the key leaves the key exactly as it was: a
  // configuration answer, or a 200 this probe could not parse (our bug, not the key's).
  const status = verdict.kind === "unsupported" || verdict.kind === "unreadable"
    ? (key.status === "disabled" ? "disabled" : key.status)
    : KEY_STATUS_FOR_KIND[verdict.kind];
  const switches = verdict.kind === "ok" ? false : verdict.switches;

  const { error } = await serviceClient.rpc("suly_service_record_provider_key_probe", {
    p_key_id: key.key_id,
    p_status: status,
    p_code: verdict.code,
    p_detail: verdict.detail,
    p_latency_ms: Math.max(0, Math.floor(answer.latencyMs)),
    p_model_count: verdict.modelCount ?? 0,
    p_switches: switches,
    // A cooldown is only meaningful when the pointer actually moved.
    p_cooldown_seconds: switches ? verdict.cooldownSeconds : 0,
  });
  if (error) return "error";
  if (verdict.kind === "ok") return "ok";
  return switches ? "switched" : "recorded";
}

async function mapLimit<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

async function runScheduledProbe(serviceClient: SupabaseClient): Promise<Response> {
  const { data, error } = await serviceClient.rpc("suly_service_list_provider_keys");
  if (error) return jsonResponse({ error: "Could not load provider keys." }, 500);

  const keys = (Array.isArray(data) ? data : []) as KeyRow[];
  const now = Date.now();
  const due = keys.filter((key) => {
    if (key.provider_enabled !== true) return false;
    if (!key.last_probe_at) return true;
    const last = Date.parse(key.last_probe_at);
    return Number.isNaN(last) ? true : now - last >= PROBE_FRESHNESS_MS;
  });

  const outcomes = await mapLimit(due, SCHEDULED_CONCURRENCY, async (key) => {
    try {
      return await probeOneKey(serviceClient, key);
    } catch {
      return "error" as KeyOutcome;
    }
  });

  const summary = outcomes.reduce(
    (counts, outcome) => {
      counts[outcome] += 1;
      return counts;
    },
    { ok: 0, switched: 0, recorded: 0, skipped: 0, error: 0 } as Record<KeyOutcome, number>,
  );

  // Only counts and key labels leave this function; no key value, no body.
  return jsonResponse({
    checked: due.length,
    registered: keys.length,
    ...summary,
  });
}

async function runSingleKeyProbe(serviceClient: SupabaseClient, keyId: string): Promise<Response> {
  const { data, error } = await serviceClient.rpc("suly_service_list_provider_keys");
  if (error) return jsonResponse({ error: "Could not load provider keys." }, 500);
  const key = ((Array.isArray(data) ? data : []) as KeyRow[]).find((row) => row.key_id === keyId);
  if (!key) return jsonResponse({ error: "Unknown provider key." }, 404);
  const outcome = await probeOneKey(serviceClient, key);
  return jsonResponse({ key_id: keyId, label: key.label, outcome });
}

async function handleRequest(request: Request): Promise<Response> {
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!supabaseUrl || !anonKey || !serviceKey) return jsonResponse({ error: "Function is not configured." }, 500);

  const serviceClient = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const authorization = await authorizeRequest(request, supabaseUrl, anonKey, serviceClient);
  if ("response" in authorization) return authorization.response;

  let body: Record<string, unknown>;
  try { body = asRecord(await request.json()); }
  catch { return jsonResponse({ error: "Invalid JSON body." }, 400); }

  if (authorization.mode === "scheduled") {
    if (body.action !== "scheduled") return jsonResponse({ error: "Invalid scheduled action." }, 400);
    try { return await runScheduledProbe(serviceClient); }
    catch { return jsonResponse({ error: "Scheduled provider key probe failed." }, 500); }
  }

  if (body.action === "probe_key") {
    if (typeof body.key_id !== "string" || body.key_id.length < 10) {
      return jsonResponse({ error: "A valid key_id is required." }, 400);
    }
    try { return await runSingleKeyProbe(serviceClient, body.key_id); }
    catch { return jsonResponse({ error: "Provider key probe failed." }, 500); }
  }

  return jsonResponse({ error: "Unknown action." }, 400);
}

Deno.serve(async (request: Request) => {
  const configuredOrigins = Deno.env.get("WEB_CORS_ORIGIN") ?? "";
  const preflight = handleCorsPreflight(request, configuredOrigins);
  if (preflight) return preflight;
  let response: Response;
  try {
    response = await handleRequest(request);
  } catch {
    response = jsonResponse({ error: "Provider key probe failed." }, 500);
  }
  return withCors(request, response, configuredOrigins);
});

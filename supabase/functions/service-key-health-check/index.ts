import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { handleCorsPreflight, withCors } from "../_shared/cors.ts";
import {
  classifyProbe,
  redactSecret,
  SERVICE_PROBES,
  serviceForSlot,
} from "../_shared/service_key_health.ts";

// One free call per key, on a schedule: the provider's own model list, voice
// list, usage or account read. Nothing here spends a token, a credit, a minute
// or an email. A key that answers stays on the working list; a key the provider
// rejects moves to the stopped list with the reason; a stopped key that answers
// again moves back and writes the 'recovered' event.
//
// The value is read from Vault inside a service-role function and is never put
// in a log line, an event row or a response body.

const corsHeaders = {
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-suly-service-key-health-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const PROBE_TIMEOUT_MS = 8_000;
const CONCURRENCY = 4;

type Target = {
  health_id: string;
  user_id: string;
  slot_key: string;
  service: string;
  probe_kind: string | null;
  status: "working" | "stopped" | "unwatchable" | "unchecked";
  has_value: boolean;
};

type Line = {
  slot_key: string;
  service: string;
  status: string;
  outcome: string;
  http: number | null;
  event: string;
  note: string;
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function isSafeEqual(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i += 1) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

async function authorize(
  request: Request,
  supabaseUrl: string,
  anonKey: string,
  serviceClient: SupabaseClient,
): Promise<{ mode: "scheduled" | "manual" } | { response: Response }> {
  const scheduledSecret = request.headers.get("x-suly-service-key-health-secret");
  if (scheduledSecret) {
    const { data: expected, error } = await serviceClient.rpc("suly_service_get_service_key_health_token");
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
  if (adminError || isAdmin !== true) {
    return { response: jsonResponse({ error: "Administrator access required." }, 403) };
  }
  return { mode: "manual" };
}

async function probeOne(serviceClient: SupabaseClient, target: Target): Promise<Line> {
  const service = serviceForSlot(target.slot_key);
  const probe = SERVICE_PROBES[service];

  if (!probe) {
    const verdict = classifyProbe(service, null, "");
    const { data: event } = await serviceClient.rpc("suly_service_record_key_health", {
      p_health_id: target.health_id,
      p_service: service,
      p_probe_kind: "none",
      p_outcome: verdict.outcome,
      p_http_status: null,
      p_note: verdict.note,
      p_latency_ms: 0,
    });
    return {
      slot_key: target.slot_key,
      service,
      status: "unwatchable",
      outcome: verdict.outcome,
      http: null,
      event: typeof event === "string" ? event : "record_failed",
      note: verdict.note,
    };
  }

  const { data: secret, error: secretError } = await serviceClient.rpc("suly_service_get_key_health_secret", {
    p_health_id: target.health_id,
  });
  if (secretError || typeof secret !== "string" || secret.length === 0) {
    const { data: event } = await serviceClient.rpc("suly_service_record_key_health", {
      p_health_id: target.health_id,
      p_service: service,
      p_probe_kind: probe.service,
      p_outcome: "no_value",
      p_http_status: null,
      p_note: "the slot has no stored value",
      p_latency_ms: 0,
    });
    return {
      slot_key: target.slot_key,
      service,
      status: "stopped",
      outcome: "no_value",
      http: null,
      event: typeof event === "string" ? event : "record_failed",
      note: "no stored value",
    };
  }

  const request = await probe.build(secret);
  let status: number | null = null;
  let body = "";
  const startedAt = Date.now();
  if (!request) {
    const verdict = classifyProbe(service, null, "");
    const { data: event } = await serviceClient.rpc("suly_service_record_key_health", {
      p_health_id: target.health_id,
      p_service: service,
      p_probe_kind: probe.service,
      p_outcome: verdict.outcome,
      p_http_status: null,
      p_note: verdict.note,
      p_latency_ms: 0,
    });
    return {
      slot_key: target.slot_key,
      service,
      status: target.status,
      outcome: verdict.outcome,
      http: null,
      event: typeof event === "string" ? event : "record_failed",
      note: verdict.note,
    };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      signal: controller.signal,
      redirect: "error",
    });
    status = response.status;
    body = await response.text().catch(() => "");
  } catch (error) {
    const aborted = controller.signal.aborted || (error instanceof Error && error.name === "AbortError");
    body = aborted ? "probe_timeout" : `provider_unreachable`;
  } finally {
    clearTimeout(timeoutId);
  }

  const latency = Date.now() - startedAt;
  const verdict = classifyProbe(service, status, body);
  const { data: event, error: recordError } = await serviceClient.rpc("suly_service_record_key_health", {
    p_health_id: target.health_id,
    p_service: service,
    p_probe_kind: probe.service,
    p_outcome: verdict.outcome,
    p_http_status: status,
    p_note: verdict.note,
    p_latency_ms: latency,
  });

  return {
    slot_key: target.slot_key,
    service,
    status: verdict.outcome === "ok" || verdict.outcome === "restricted"
      ? "working"
      : verdict.outcome === "auth_failed" || verdict.outcome === "quota_exhausted" || verdict.outcome === "no_value"
        ? "stopped"
        : verdict.outcome === "probe_undefined"
          ? "unwatchable"
          : target.status,
    outcome: verdict.outcome,
    http: status,
    event: recordError ? "record_failed" : typeof event === "string" ? event : "recorded",
    note: redactSecret(verdict.note, secret),
  };
}

async function runSweep(serviceClient: SupabaseClient, limit: number): Promise<{ lines: Line[]; counts: Record<string, number> }> {
  const { data, error } = await serviceClient.rpc("suly_service_key_health_targets", { p_limit: limit });
  if (error) {
    throw new Error(`target query failed: ${error.message}`);
  }
  const targets = (Array.isArray(data) ? data : []) as Target[];
  const lines: Line[] = [];

  for (let i = 0; i < targets.length; i += CONCURRENCY) {
    const batch = targets.slice(i, i + CONCURRENCY);
    const results = await Promise.all(batch.map((target) => probeOne(serviceClient, target)));
    lines.push(...results);
  }

  const counts = {
    checked: lines.length,
    working: lines.filter((line) => line.status === "working").length,
    stopped: lines.filter((line) => line.status === "stopped").length,
    unwatchable: lines.filter((line) => line.status === "unwatchable").length,
    recovered: lines.filter((line) => line.event === "recovered").length,
    inconclusive: lines.filter((line) => line.event === "probe_inconclusive").length,
  };
  return { lines, counts };
}

Deno.serve(async (request) => {
  try {
    return await handle(request);
  } catch (error) {
    console.error("service-key-health-check failed", error instanceof Error ? error.message : String(error));
    return withCors(
      request,
      jsonResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }, 500),
    );
  }
});

async function handle(request: Request): Promise<Response> {
  const preflight = handleCorsPreflight(request);
  if (preflight) return preflight;
  if (request.method !== "POST") {
    return withCors(request, jsonResponse({ error: "Method not allowed." }, 405));
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  if (!supabaseUrl || !serviceRoleKey || !anonKey) {
    return withCors(request, jsonResponse({ error: "Server is not configured." }, 500));
  }

  const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const auth = await authorize(request, supabaseUrl, anonKey, serviceClient);
  if ("response" in auth) return withCors(request, auth.response);

  let limit = 12;
  try {
    const payload = await request.json().catch(() => ({}));
    const requested = Number((payload as { limit?: unknown })?.limit);
    if (Number.isFinite(requested) && requested > 0) limit = Math.min(Math.trunc(requested), 60);
  } catch {
    // An empty body is the normal scheduled case.
  }

  try {
    const { lines, counts } = await runSweep(serviceClient, limit);
    return withCors(request, jsonResponse({ ok: true, mode: auth.mode, counts, results: lines }));
  } catch (error) {
    console.error("service-key-health sweep failed", error instanceof Error ? error.message : String(error));
    return withCors(
      request,
      jsonResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }, 500),
    );
  }
}

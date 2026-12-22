import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { handleCorsPreflight, withCors } from "../_shared/cors.ts";
import { buildTextCapabilityEvidencePatch, type ExistingTextCapabilityEvidence } from "./capability_evidence.ts";

const corsHeaders = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-suly-health-check-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const MAX_OUTPUT_TOKENS = 64;
const MAX_PROBE_TIMEOUT_MS = 10_000;
const MANUAL_PROBE_TIMEOUT_MS = 20_000;
const SCHEDULED_CONCURRENCY = 5;
const PROBE_PROMPT = "Reply with OK.";
const MANUAL_PROBE_PROMPT = "Reply with OK.";

type ModelRow = {
  id: number;
  name: string;
  provider_id: number;
  model_identifier: string;
  enabled: boolean;
  routing_group: string;
  response_timeout_ms: number | null;
  capabilities_json?: string | Record<string, unknown> | null;
};
type ProviderRow = {
  id: number;
  name: string;
  provider_type: string;
  base_url: string | null;
  enabled: boolean;
  timeout_seconds: number | null;
};
type ProbeResult = { status: "success" | "error"; duration_ms: number; error_code: string | null };
type CheckSummary = { checked: number; succeeded: number; failed: number; skipped: number };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function safeChatEndpoint(value: unknown, providerType?: string): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value.trim());
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || !host) return null;
    if (host === "localhost" || host === "metadata" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return null;
    if (/^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) return null;
    if (host.includes(":") || /^\d+(?:\.\d+){3}$/.test(host)) return null;
    const baseUrl = url.toString().replace(/\/+$/, "");
    const googleOpenAiPath = providerType === "google_ai" && !url.pathname.replace(/\/+$/, "").endsWith("/openai")
      ? "/openai"
      : "";
    return `${baseUrl}${googleOpenAiPath}/chat/completions`;
  } catch {
    return null;
  }
}

function isChatCapable(raw: unknown): boolean {
  let capabilities = asRecord(raw);
  if (typeof raw === "string") {
    try { capabilities = asRecord(JSON.parse(raw)); } catch { return true; }
  }
  return capabilities.chat !== false;
}

function contentText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value.map((part) => {
      if (typeof part === "string") return part;
      const item = asRecord(part);
      return contentText(item.text ?? item.content ?? item.output_text);
    }).join("");
  }
  if (value && typeof value === "object") {
    const item = asRecord(value);
    return contentText(item.text ?? item.content ?? item.output_text);
  }
  return "";
}

function inspectCompletion(payload: unknown): { hasText: boolean; errorCode: string } {
  const root = asRecord(payload);
  const choices = Array.isArray(root.choices) ? root.choices : [];
  const firstChoice = asRecord(choices[0]);
  const message = asRecord(firstChoice.message);
  const delta = asRecord(firstChoice.delta);
  const response = asRecord(root.response);
  const outputRows = Array.isArray(root.output) ? root.output : [];
  const outputText = outputRows.map((row) => {
    const item = asRecord(row);
    return contentText(item.content ?? item.text ?? item.output_text ?? item.summary);
  }).join("");
  const candidates = [
    message.content, message.reasoning_content, message.reasoning, message.analysis,
    message.refusal, delta.content, delta.reasoning_content, delta.reasoning, delta.text,
    firstChoice.text, firstChoice.reasoning, root.output_text,
    response.output_text, outputText,
  ];
  if (candidates.some((value) => contentText(value).trim().length > 0)) {
    return { hasText: true, errorCode: "" };
  }
  const finishReason = String(firstChoice.finish_reason ?? firstChoice.stop_reason ?? "").toLowerCase();
  if (finishReason === "length" || finishReason === "max_tokens") {
    return { hasText: false, errorCode: "response_truncated" };
  }
  if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
    return { hasText: false, errorCode: "tool_call_only" };
  }
  if (choices.length === 0 && outputRows.length === 0 && !root.output_text && !response.output_text) {
    return { hasText: false, errorCode: root.error ? "provider_returned_error" : "empty_response_no_choices" };
  }
  return { hasText: false, errorCode: "empty_response" };
}

function isSafeKeyEqual(left: string, right: string): boolean {
  const encoder = new TextEncoder();
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i += 1) mismatch |= a[i] ^ b[i];
  return mismatch === 0;
}

async function authorizeRequest(
  request: Request,
  supabaseUrl: string,
  anonKey: string,
  serviceClient: SupabaseClient,
): Promise<{ mode: "manual" | "scheduled" } | { response: Response }> {
  const scheduledSecret = request.headers.get("x-suly-health-check-secret");
  if (scheduledSecret) {
    const { data: expectedSecret, error } = await serviceClient.rpc("suly_service_get_model_health_check_token");
    if (error || typeof expectedSecret !== "string" || !isSafeKeyEqual(scheduledSecret, expectedSecret)) {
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

async function probeModel(
  model: ModelRow,
  provider: ProviderRow,
  apiKey: string,
  prompt = PROBE_PROMPT,
  timeoutCap = MAX_PROBE_TIMEOUT_MS,
): Promise<ProbeResult> {
  const startedAt = Date.now();
  const endpoint = safeChatEndpoint(provider.base_url, provider.provider_type);
  if (!endpoint) return { status: "error", duration_ms: 0, error_code: "provider_url_invalid" };

  const configuredTimeout = Number(model.response_timeout_ms) || 10_000;
  const timeoutMs = Math.max(1_000, Math.min(timeoutCap, configuredTimeout));
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        model: model.model_identifier,
        messages: [{ role: "user", content: prompt }],
        temperature: 0,
        max_tokens: MAX_OUTPUT_TOKENS,
        // Manual health checks use a normal JSON completion. Some OpenAI-compatible
        // gateways accept streaming chat calls but emit frames the probe cannot
        // parse reliably, which used to be reported as empty_response.
        stream: false,
      }),
      signal: controller.signal,
      redirect: "error",
    });

    if (!response.ok) {
      return { status: "error", duration_ms: Date.now() - startedAt, error_code: `provider_http_${response.status}` };
    }
    if (!response.body) {
      return { status: "error", duration_ms: Date.now() - startedAt, error_code: "empty_response" };
    }

    // Parse normal JSON even when a gateway labels it text/plain; retain SSE
    // fallback for OpenAI-compatible gateways that ignore stream:false.
    const rawBody = await response.text();
    if (!rawBody.trim()) {
      return { status: "error", duration_ms: Date.now() - startedAt, error_code: "empty_response" };
    }
    try {
      const inspected = inspectCompletion(JSON.parse(rawBody));
      return inspected.hasText
        ? { status: "success", duration_ms: Date.now() - startedAt, error_code: null }
        : { status: "error", duration_ms: Date.now() - startedAt, error_code: inspected.errorCode };
    } catch {
      // Continue to the SSE parser below.
    }

    let sawSseFrame = false;
    let lastSseError = "empty_response";
    for (const line of rawBody.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const data = trimmed.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      sawSseFrame = true;
      try {
        const inspected = inspectCompletion(JSON.parse(data));
        if (inspected.hasText) {
          return { status: "success", duration_ms: Date.now() - startedAt, error_code: null };
        }
        if (inspected.errorCode !== "empty_response") lastSseError = inspected.errorCode;
      } catch {
        // Ignore non-JSON SSE metadata frames.
      }
    }
    return {
      status: "error",
      duration_ms: Date.now() - startedAt,
      error_code: sawSseFrame ? lastSseError : "unexpected_response_format",
    };
    } catch (error) {
    const timedOut = controller.signal.aborted || (error instanceof Error && error.name === "AbortError");
    return {
      status: "error",
      duration_ms: Date.now() - startedAt,
      // MAX_PROBE_TIMEOUT_MS is our cap, not the model's: a probe that runs out of our own
        // window must not count as the model failing three times and getting restricted.
        error_code: timedOut ? "probe_timeout" : "provider_unreachable",
    };
  } finally {
    clearTimeout(timeoutId);
    controller.abort();
  }
}

// The probe must resolve a credential the same way the router does, or it measures something
// nobody serves. The router asks suly_service_get_active_provider_key(provider, model), which
// reads the rotation table ai_provider_keys; this file used to ask
// suly_service_get_provider_api_key, which reads ai_providers.api_key_vault_id - a column that is
// NULL for every provider that moved to rotation. On 17 Dec that made the probe record
// credential_unavailable against healthy models, and three of those restricted 13 of them at
// 09:00, emptying the planner pool. Same question, same way, one source of truth.
export async function getModelKey(
  serviceClient: SupabaseClient,
  providerId: number,
  modelIdentifier: string,
): Promise<string | null> {
  const { data, error } = await serviceClient.rpc("suly_service_get_active_provider_key", {
    p_provider_id: providerId,
    p_model_identifier: modelIdentifier,
  });
  if (!error) {
    const row = (Array.isArray(data) ? data[0] : data) as
      | { configured?: boolean; api_key?: string | null }
      | null
      | undefined;
    // configured === false means "this provider has no rotation rows": the legacy single key is
    // the answer, exactly as the router treats it. A configured row with no key means the chain is
    // exhausted or every key is disabled, which is a credential fact, not a model failure - the
    // recorder leaves that out of the restriction count (see suly_record_model_probe).
    if (row && row.configured !== false) {
      return typeof row.api_key === "string" && row.api_key.length > 0 ? row.api_key : null;
    }
  }
  const { data: legacy, error: legacyError } = await serviceClient.rpc("suly_service_get_provider_api_key", {
    p_provider_id: providerId,
  });
  return !legacyError && typeof legacy === "string" && legacy.length > 0 ? legacy : null;
}

// Flexible probe cadence: healthy enabled models get 3 checks/day (480 min),
// restricted or manually disabled models are re-probed every ~2 hours until
// they recover. Intervals come from ai_router_settings when the columns exist,
// otherwise the safe defaults above apply.
async function getProbeIntervals(serviceClient: SupabaseClient): Promise<{ healthyMinutes: number; restrictedMinutes: number }> {
  const fallback = { healthyMinutes: 480, restrictedMinutes: 120 };
  try {
    const { data, error } = await serviceClient
      .from("ai_router_settings")
      .select("probe_interval_minutes,restricted_probe_interval_minutes")
      .eq("id", 1)
      .maybeSingle();
    if (error || !data) return fallback;
    const healthy = Number((data as { probe_interval_minutes?: unknown }).probe_interval_minutes);
    const restricted = Number((data as { restricted_probe_interval_minutes?: unknown }).restricted_probe_interval_minutes);
    return {
      healthyMinutes: Number.isFinite(healthy) && healthy >= 5 && healthy <= 10_080 ? Math.floor(healthy) : fallback.healthyMinutes,
      restrictedMinutes: Number.isFinite(restricted) && restricted >= 5 && restricted <= 10_080 ? Math.floor(restricted) : fallback.restrictedMinutes,
    };
  } catch {
    return fallback;
  }
}

function slotKeyFor(modelId: number, intervalMinutes: number): string {
  const slot = Math.floor(Date.now() / (intervalMinutes * 60_000));
  return `scheduled:${modelId}:${intervalMinutes}m-${slot}`;
}

type ProbeEligibility = { skip: false; intervalMinutes: number; isRestricted: boolean } | { skip: true; reason: "provider_missing_or_disabled" };

function probeEligibility(
  model: ModelRow,
  provider: ProviderRow | undefined,
  autoRestricted: boolean,
  intervals: { healthyMinutes: number; restrictedMinutes: number },
): ProbeEligibility {
  const isRestricted = model.enabled === false || model.routing_group === "disabled" || autoRestricted;
  if (!provider || !provider.enabled) return { skip: true, reason: "provider_missing_or_disabled" };
  return { skip: false, intervalMinutes: isRestricted ? intervals.restrictedMinutes : intervals.healthyMinutes, isRestricted };
}

async function recordProbe(
  serviceClient: SupabaseClient,
  model: ModelRow,
  provider: ProviderRow,
  runType: "manual" | "scheduled",
  checkKey: string,
  result: ProbeResult,
): Promise<void> {
  const { error } = await serviceClient.rpc("suly_record_model_probe", {
    p_model_id: model.id,
    p_provider_id: provider.id,
    p_model_name: model.name,
    p_provider_name: provider.name,
    p_run_type: runType,
    p_status: result.status,
    p_duration_ms: Math.max(0, Math.floor(result.duration_ms)),
    p_error_code: result.error_code,
    p_check_key: checkKey,
  });
  if (error) throw new Error("Could not persist health-check result.");
}

async function syncTextCapabilityEvidence(
  serviceClient: SupabaseClient,
  model: ModelRow,
  provider: ProviderRow,
  checkKey: string,
  result: ProbeResult,
  isRestricted: boolean,
): Promise<void> {
  const providerEndpoint = safeChatEndpoint(provider.base_url, provider.provider_type);
  if (!providerEndpoint) return;

  try {
    const { data: existing, error: readError } = await serviceClient
      .from("ai_model_capability_evidence")
      .select("vendor_claim_status,vendor_evidence_url,suly_test_status,suly_evidence_url,suly_tested_at,notes,updated_by")
      .eq("model_id", model.id)
      .eq("capability_key", "text")
      .maybeSingle();
    if (readError) throw readError;

    const patch = buildTextCapabilityEvidencePatch({
      modelId: model.id,
      providerEndpoint,
      checkKey,
      result,
      isRestricted,
      existing: existing as ExistingTextCapabilityEvidence | null,
    });
    if (!patch) return;

    const { error: writeError } = await serviceClient
      .from("ai_model_capability_evidence")
      .upsert(patch, { onConflict: "model_id,capability_key" });
    if (writeError) throw writeError;
  } catch (error) {
    console.warn(
      "Could not synchronize text capability evidence from model probe:",
      error instanceof Error ? error.message : String(error),
    );
  }
}

async function runManualTest(serviceClient: SupabaseClient, modelId: number): Promise<Response> {
  const { data: modelData, error: modelError } = await serviceClient
    .from("ai_models")
    .select("id,name,provider_id,model_identifier,enabled,routing_group,response_timeout_ms,capabilities_json")
    .eq("id", modelId)
    .maybeSingle();
  if (modelError || !modelData) return jsonResponse({ error: "Model not found." }, 404);
  const model = modelData as ModelRow;
  if (!isChatCapable(model.capabilities_json)) {
    return jsonResponse({ model_id: model.id, status: "error", duration_ms: 0, error_code: "model_not_chat_capable" }, 200);
  }

  const { data: providerData, error: providerError } = await serviceClient
    .from("ai_providers")
    .select("id,name,provider_type,base_url,enabled,timeout_seconds")
    .eq("id", model.provider_id)
    .maybeSingle();
  if (providerError || !providerData) return jsonResponse({ error: "Provider not found." }, 404);
  const provider = providerData as ProviderRow;
  const intervals = await getProbeIntervals(serviceClient);
  const { data: healthRow } = await serviceClient
    .from("ai_model_health")
    .select("auto_restricted")
    .eq("model_id", model.id)
    .maybeSingle();
  const eligibility = probeEligibility(model, provider, (healthRow as { auto_restricted?: boolean } | null)?.auto_restricted === true, intervals);
  if (!provider.enabled) {
    const skipped: ProbeResult = { status: "error", duration_ms: 0, error_code: "provider_disabled" };
    // Manual tests count toward the periodic daily checks; provider-disabled
    // models are logged on their own key so they never consume a live slot.
    await recordProbe(serviceClient, model, provider, "manual", `scheduled:${model.id}:manual-offline:${crypto.randomUUID()}`, skipped);
    return jsonResponse({ model_id: model.id, status: "error", duration_ms: 0, error_code: "provider_disabled" });
  }

  const apiKey = await getModelKey(serviceClient, provider.id, model.model_identifier);
  const result = apiKey
    ? await probeModel(model, provider, apiKey, MANUAL_PROBE_PROMPT, MANUAL_PROBE_TIMEOUT_MS)
    : { status: "error", duration_ms: 0, error_code: "credential_unavailable" } satisfies ProbeResult;
  // Recording the manual run as the current periodic slot makes a manual test
  // count as one of the day's scheduled checks instead of duplicating effort.
  const checkKey = eligibility.skip ? `scheduled:${model.id}:manual:${crypto.randomUUID()}` : slotKeyFor(model.id, eligibility.intervalMinutes);
  await recordProbe(
    serviceClient,
    model,
    provider,
    "manual",
    checkKey,
    result,
  );
  await syncTextCapabilityEvidence(serviceClient, model, provider, checkKey, result, eligibility.skip || eligibility.isRestricted);
  return jsonResponse({ model_id: model.id, status: result.status, duration_ms: result.duration_ms, error_code: result.error_code });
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

/**
 * The models a scheduled probe may spend a key on: enabled ones, and chat-capable ones.
 *
 * `enabled` is the owner's switch. Measured 22 Dec: this read took every model in the table and
 * filtered only on chat-capability, so a model he had switched off was probed on every round, its
 * failures were written into key health, and the counts reported work nobody asked for. A model he
 * turned off is not a candidate for a probe either - switching it back on is what starts the probing.
 */
export function probeableModels(rows: readonly ModelRow[]): ModelRow[] {
  return rows.filter((model) => model.enabled !== false && isChatCapable(model.capabilities_json));
}

async function runScheduledChecks(serviceClient: SupabaseClient): Promise<Response> {
  const { data: modelData, error: modelError } = await serviceClient
    .from("ai_models")
    .select("id,name,provider_id,model_identifier,enabled,routing_group,response_timeout_ms,capabilities_json")
    .eq("enabled", true)
    .order("id", { ascending: true })
    .limit(500);
  if (modelError) return jsonResponse({ error: "Could not load models." }, 500);

  const models = probeableModels((modelData ?? []) as ModelRow[]);
  if (models.length === 0) return jsonResponse({ checked: 0, succeeded: 0, failed: 0, skipped: 0 });
  const providerIds = [...new Set(models.map((model) => model.provider_id))];
  const { data: providerData, error: providerError } = await serviceClient
    .from("ai_providers")
    .select("id,name,provider_type,base_url,enabled,timeout_seconds")
    .in("id", providerIds)
    .eq("enabled", true)
    .limit(500);
  if (providerError) return jsonResponse({ error: "Could not load enabled providers." }, 500);
  const providers = new Map<number, ProviderRow>((providerData ?? []).map((row) => [Number(row.id), row as ProviderRow]));
  // One credential per model, not per provider: a rotation key may cover some of a provider's
  // models and not others, and the router resolves per model.
  const modelKeys = new Map<string, string | null>();
  const keyFor = async (model: ModelRow): Promise<string | null> => {
    const cacheKey = `${model.provider_id}:${model.model_identifier}`;
    if (modelKeys.has(cacheKey)) return modelKeys.get(cacheKey) ?? null;
    const resolved = await getModelKey(serviceClient, model.provider_id, model.model_identifier);
    modelKeys.set(cacheKey, resolved);
    return resolved;
  };
  await Promise.all(models.map((model) => keyFor(model)));
  const intervals = await getProbeIntervals(serviceClient);
  const { data: healthData, error: healthError } = await serviceClient
    .from("ai_model_health")
    .select("model_id,auto_restricted")
    .limit(1000);
  if (healthError) return jsonResponse({ error: "Could not load model health." }, 500);
  const autoRestricted = new Map<number, boolean>((healthData ?? []).map((row) => [Number(row.model_id), row.auto_restricted === true]));

  // Healthy enabled models run on the long cadence (3 checks/day by default);
  // restricted or manually disabled models run on the short recovery cadence
  // (~every 2 hours by default) until a passing probe restores them.
  const results = await mapLimit(models, SCHEDULED_CONCURRENCY, async (model): Promise<"success" | "error" | "skipped"> => {
    const provider = providers.get(model.provider_id);
    // A model whose provider was removed or is not loaded cannot be probed.
    // Skip it rather than dereferencing an absent provider or recording a false failure.
    if (!provider) return "skipped";
    const eligibility = probeEligibility(model, provider, autoRestricted.get(model.id) === true, intervals);
    if (eligibility.skip) return "skipped";
    const checkKey = slotKeyFor(model.id, eligibility.intervalMinutes);
    const { data: existing, error: existingError } = await serviceClient
      .from("ai_model_probe_logs")
      .select("check_key")
      .eq("check_key", checkKey)
      .maybeSingle();
    if (existingError) return "error";
    if (existing) return "skipped";

    const apiKey = await keyFor(model);
    const result: ProbeResult = !apiKey
      ? { status: "error", duration_ms: 0, error_code: "credential_unavailable" }
      : await probeModel(model, provider, apiKey);
    await recordProbe(serviceClient, model, provider, "scheduled", checkKey, result);
    await syncTextCapabilityEvidence(serviceClient, model, provider, checkKey, result, eligibility.isRestricted);
    return result.status;
  });

  const summary: CheckSummary = results.reduce((counts, status) => {
    counts.checked += 1;
    if (status === "success") counts.succeeded += 1;
    else if (status === "error") counts.failed += 1;
    else counts.skipped += 1;
    return counts;
  }, { checked: 0, succeeded: 0, failed: 0, skipped: 0 });
  return jsonResponse(summary);
}

async function handleModelHealthCheckRequest(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) return jsonResponse({ error: "Server configuration is incomplete." }, 500);

  const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const authorization = await authorizeRequest(request, supabaseUrl, anonKey, serviceClient);
  if ("response" in authorization) return authorization.response;

  let body: Record<string, unknown>;
  try { body = asRecord(await request.json()); }
  catch { return jsonResponse({ error: "Invalid JSON body." }, 400); }

  if (authorization.mode === "scheduled") {
    if (body.action !== "scheduled") return jsonResponse({ error: "Invalid scheduled action." }, 400);
    try { return await runScheduledChecks(serviceClient); }
    catch { return jsonResponse({ error: "Scheduled model checks failed." }, 500); }
  }

  if (body.action !== "test_model" || !Number.isInteger(body.model_id) || Number(body.model_id) < 1) {
    return jsonResponse({ error: "A valid model_id is required." }, 400);
  }
  try { return await runManualTest(serviceClient, Number(body.model_id)); }
  catch { return jsonResponse({ error: "Model test failed." }, 500); }
}

// Served only when this file is the entrypoint. Without the guard, importing it from a test binds port
// 8000, and the gate passes only because it runs with -A: the defect hid behind the gate. Measured 21 Dec.
if (import.meta.main) {
  Deno.serve(async (request: Request) => {
    const configuredOrigins = Deno.env.get("WEB_CORS_ORIGIN") ?? "";
    const preflight = handleCorsPreflight(request, configuredOrigins);
    if (preflight) return preflight;
    let response: Response;
    try {
      response = await handleModelHealthCheckRequest(request);
    } catch {
      response = jsonResponse({ error: "Model health check failed." }, 500);
    }
    return withCors(request, response, configuredOrigins);
  });
}

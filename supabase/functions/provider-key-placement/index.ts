// supabase/functions/provider-key-placement/index.ts
//
// Automatic placement for a provider key. The owner's order at 02:11: when a key is
// added, the system works out what model it holds, measures it, places it, and sends
// him a confirmation of what was distributed and where. And, in his words, the model
// that answers him must be the best one free at that moment, not the cheapest one that
// works, so placement is decided from a measurement and never from a vendor tier.
//
// Two guarantees this function holds:
//   * nothing is placed that a key does not serve. The key row is written first, with
//     exactly the identifiers that passed, and every model row is then verified through
//     suly_service_get_active_provider_key. A model whose key does not resolve is
//     removed again, so the pool never holds a model that looks available and answers
//     nothing.
//   * manual mode writes no model row at all. It measures, records the proposal, and
//     stands aside.
//
// The confirmation sentence is returned to the caller and recorded in
// suly_provider_key_placement_notices. It is not shown in a screen nobody opens.

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { handleCorsPreflight, withCors } from "../_shared/cors.ts";
import { describePlacement, planInstructedPlacement, planPlacement, type DisplacedModel, type ModelMeasurement, type PlacementMode } from "../_shared/placement.ts";

const corsHeaders = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/** Measured: below this every reasoning row was cut off mid-thought. */
const PROBE_MAX_TOKENS = 900;
const PROBE_TIMEOUT_MS = 25_000;
/** A run measures at most this many models, free ones first, so one key cannot cost an hour. */
const MAX_MODELS_MEASURED = 12;

const PROBE_SYSTEM = "You are being measured. Reply with one JSON object and nothing else.";
const PROBE_USER =
  'Return exactly one JSON object with these keys: "capital_of_japan" (the capital city), "sum" (the integer 17*23), "reverse_python" (a one-line Python expression that reverses the string s), "word" (the word rhythm). No prose, no markdown fences.';

const NON_CHAT = /(whisper|prompt-guard|orpheus|embed|tts|rerank|moderation|guard-2|lyria|video|image|speech)/i;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function scoreProbe(text: string): number {
  const cleaned = text.replace(/^\s*```(?:json)?/i, "").replace(/```\s*$/, "").trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) return 0;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(match[0]) as Record<string, unknown>;
  } catch {
    return 0;
  }
  let score = 0;
  if (String(parsed.capital_of_japan ?? "").toLowerCase().includes("tokyo")) score += 1;
  const sum = Number(parsed.sum);
  if (Number.isFinite(sum) && sum === 391) score += 1;
  const reverse = String(parsed.reverse_python ?? "");
  if (reverse.includes("[::-1]") || reverse.includes("reversed")) score += 1;
  if (String(parsed.word ?? "").trim().toLowerCase() === "rhythm") score += 1;
  return score;
}

async function measureModel(baseUrl: string, apiKey: string, identifier: string): Promise<ModelMeasurement> {
  const started = Date.now();
  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: identifier,
        messages: [{ role: "system", content: PROBE_SYSTEM }, { role: "user", content: PROBE_USER }],
        max_tokens: PROBE_MAX_TOKENS,
        temperature: 0,
      }),
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    const latencyMs = Date.now() - started;
    if (response.status !== 200) return { identifier, status: response.status, latencyMs, score: 0 };
    const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
    const content = payload.choices?.[0]?.message?.content ?? "";
    return { identifier, status: 200, latencyMs, score: scoreProbe(content) };
  } catch {
    return { identifier, status: 0, latencyMs: Date.now() - started, score: 0 };
  }
}

async function discoverFreeModels(baseUrl: string, apiKey: string): Promise<Array<{ id: string; free: boolean; contextWindow: number | null }>> {
  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (response.status !== 200) return [];
    const payload = await response.json() as { data?: Array<Record<string, unknown>> };
    return (payload.data ?? [])
      .map((row) => {
        const id = String(row.id ?? "");
        const pricing = (row.pricing ?? {}) as Record<string, unknown>;
        const input = Number(pricing.input_usd_per_1m ?? pricing.prompt ?? 1);
        const output = Number(pricing.output_usd_per_1m ?? pricing.completion ?? 1);
        const free = id.endsWith(":free") || (Number.isFinite(input) && Number.isFinite(output) && input === 0 && output === 0);
        const ctx = Number(row.context_length ?? row.context_window ?? 0);
        return { id, free, contextWindow: Number.isFinite(ctx) && ctx > 0 ? ctx : null };
      })
      .filter((row) => row.id.length > 0 && !NON_CHAT.test(row.id));
  } catch {
    return [];
  }
}

async function handle(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!url || !serviceKey) return jsonResponse({ error: "Server configuration is incomplete." }, 500);
  const supabase: SupabaseClient = createClient(url, serviceKey, { auth: { persistSession: false } });

  const body = await request.json().catch(() => null) as { provider_id?: number; key_label?: string; instructed_model?: string } | null;
  const providerId = Number(body?.provider_id);
  if (!Number.isSafeInteger(providerId) || providerId <= 0) return jsonResponse({ error: "A valid provider_id is required." }, 422);

  // The switch. A missing settings function means the migration has not run, and the
  // safe reading of that is manual: never place something unreviewed because a table
  // is absent.
  let mode: PlacementMode = "manual";
  const modeResult = await supabase.rpc("suly_service_placement_mode");
  if (!modeResult.error && (modeResult.data === "auto" || modeResult.data === "manual")) mode = modeResult.data;

  const { data: provider, error: providerError } = await supabase
    .from("ai_providers")
    .select("id,name,provider_type,base_url,enabled,api_key_vault_id")
    .eq("id", providerId)
    .maybeSingle();
  if (providerError) return jsonResponse({ error: "Could not read the provider." }, 500);
  if (!provider) return jsonResponse({ error: "Provider not found." }, 404);
  const baseUrl = typeof provider.base_url === "string" ? provider.base_url : "";
  if (!/^https:\/\//.test(baseUrl)) return jsonResponse({ error: "The provider has no valid HTTPS base URL." }, 422);

  // The key. A named key row wins, so placing a second key does not re-measure the
  // first one's models with the wrong credential.
  let keyLabel = typeof body?.key_label === "string" ? body.key_label : "";
  let apiKey = "";
  if (keyLabel) {
    const { data: keyRow } = await supabase
      .from("ai_provider_keys")
      .select("id,label")
      .eq("provider_id", providerId)
      .eq("label", keyLabel)
      .maybeSingle();
    if (!keyRow) return jsonResponse({ error: "That key label does not exist for this provider." }, 404);
    const secret = await supabase.rpc("suly_service_get_provider_key_secret", { p_key_id: keyRow.id });
    if (!secret.error && typeof secret.data === "string") apiKey = secret.data;
  } else {
    const secret = await supabase.rpc("suly_service_get_provider_api_key", { p_provider_id: providerId });
    if (!secret.error && typeof secret.data === "string") apiKey = secret.data;
    keyLabel = `${provider.name}-primary`;
  }
  if (!apiKey) return jsonResponse({ error: "The stored API key could not be read for this provider." }, 422);

  // Placement by instruction. A key that carries one named model is placed with that
  // model and nothing else: the probe would find its siblings and place them too, and
  // the owner said this one is placed by his instruction, not by measurement.
  // The instruction lives on the key row, so a key added at three in the morning is
  // placed alone without anyone having to say the model name in a message. A body field
  // still wins, for a one-off.
  let instructedModel = typeof body?.instructed_model === "string" ? body.instructed_model.trim() : "";
  if (!instructedModel) {
    const instruction = await supabase.rpc("suly_service_placement_instruction", {
      p_provider_id: providerId,
      p_key_label: keyLabel,
    });
    const row = Array.isArray(instruction.data) ? instruction.data[0] : instruction.data;
    if (!instruction.error && row && typeof row.model_identifier === "string") {
      instructedModel = row.model_identifier.trim();
    }
  }

  const discovered = instructedModel ? [] : await discoverFreeModels(baseUrl, apiKey);
  if (discovered.length === 0 && !instructedModel) {
    const summary = `${provider.name}: the model list came back empty, so nothing was measured and nothing was placed.`;
    await supabase.rpc("suly_service_record_placement_notice", {
      p_provider_id: providerId, p_provider_name: provider.name, p_key_label: keyLabel, p_mode: mode,
      p_placed: 0, p_skipped: 0, p_summary: summary, p_detail: { reason: "empty_model_list" },
    });
    return jsonResponse({ success: false, mode, summary, placed: [], skipped: [] }, 200);
  }

  // Free rows first, then the rest, and never more than the cap: measuring 95 paid
  // models that answer 402 spends the run and teaches nothing.
  const ordered = [...discovered].sort((a, b) => Number(b.free) - Number(a.free));
  const toMeasure = ordered.slice(0, MAX_MODELS_MEASURED);
  const measurements: ModelMeasurement[] = [];
  for (const model of toMeasure) {
    const measurement = await measureModel(baseUrl, apiKey, model.id);
    measurements.push({ ...measurement, contextWindow: model.contextWindow, free: model.free });
  }

  const plan = instructedModel
    ? planInstructedPlacement(instructedModel)
    : planPlacement(measurements, mode);
  let summary = instructedModel
    ? `Key ${keyLabel} on ${provider.name} is live with ${instructedModel} only, placed by his instruction. Nothing else on this provider was measured, added or enabled.`
    : describePlacement(provider.name, keyLabel, plan, measurements.length);

  if (plan.placements.length === 0 || plan.proposedOnly) {
    await supabase.rpc("suly_service_record_placement_notice", {
      p_provider_id: providerId, p_provider_name: provider.name, p_key_label: keyLabel, p_mode: mode,
      p_placed: 0, p_skipped: plan.skipped.length, p_summary: summary,
      p_detail: { placements: plan.placements, skipped: plan.skipped, measured: measurements.length },
    });
    return jsonResponse({ success: plan.placements.length > 0, mode, summary, placed: [], proposed: plan.placements, skipped: plan.skipped }, 200);
  }

  const placedIdentifiers = plan.placements.map((placement) => placement.identifier);

  // The key row first, with exactly the identifiers that passed. A model row written
  // before its key exists is the orphan the owner asked us never to create.
  const keyWrite = await supabase
    .from("ai_provider_keys")
    .upsert({
      provider_id: providerId,
      label: keyLabel,
      account_hint: null,
      vault_secret_id: provider.api_key_vault_id,
      models: placedIdentifiers,
      priority: 20,
      status: "active",
    }, { onConflict: "provider_id,label" });
  if (keyWrite.error || !provider.api_key_vault_id) {
    const blocked = `${provider.name}: measured ${measurements.length} models but could not register the key, so nothing was placed.`;
    await supabase.rpc("suly_service_record_placement_notice", {
      p_provider_id: providerId, p_provider_name: provider.name, p_key_label: keyLabel, p_mode: mode,
      p_placed: 0, p_skipped: plan.skipped.length, p_summary: blocked,
      p_detail: { reason: "key_row_unavailable", error: keyWrite.error?.message ?? "no vault secret on the provider" },
    });
    return jsonResponse({ success: false, mode, summary: blocked, placed: [], skipped: plan.skipped }, 200);
  }

  // What each lane was holding before this run. Read before the writes so the sentence
  // can say what a model displaced, not just where it went.
  const displaced: DisplacedModel[] = [];
  const newIdentifiers = new Set(placedIdentifiers);
  for (const role of ["chat", "planner", "worker", "summarizer"] as const) {
    if (!plan.placements.some((placement) => placement.roles.includes(role))) continue;
    // What the lane is holding now, read from the order itself. There is no second
    // table to ask: suly_service_model_order is the only place an order comes from.
    const { data: current } = await supabase.rpc("suly_service_model_order", { p_job: role });
    const rows = (current ?? []) as Array<{ order_position?: number; model_identifier?: string }>;
    const holder = rows
      .map((row) => ({
        priority: Number(row.order_position ?? 999),
        identifier: String(row.model_identifier ?? ""),
      }))
      .find((candidate) => candidate.identifier.length > 0 && !newIdentifiers.has(candidate.identifier));
    if (holder) displaced.push({ role, identifier: holder.identifier });
  }
  if (displaced.length) summary = describePlacement(provider.name, keyLabel, plan, measurements.length, displaced);

  const placed: string[] = [];
  const removed: string[] = [];
  for (const placement of plan.placements) {
    const { data: existing } = await supabase
      .from("ai_models")
      .select("id")
      .eq("provider_id", providerId)
      .eq("model_identifier", placement.identifier)
      .maybeSingle();

    let modelId = Number(existing?.id ?? 0);
    if (!modelId) {
      const nextId = await supabase.from("ai_models").select("id").order("id", { ascending: false }).limit(1).maybeSingle();
      modelId = Number(nextId.data?.id ?? 0) + 1;
      const insert = await supabase.from("ai_models").insert({
        id: modelId,
        name: placement.identifier,
        provider_id: providerId,
        model_identifier: placement.identifier,
        enabled: true,
        priority: placement.priority,
        routing_group: "free_race",
        allowed_tiers: ["free", "lite", "pro", "max"],
        capabilities_json: placement.capabilities,
        allowed_modes: ["chat", "agent"],
        task_roles: placement.roles,
        context_window: measurements.find((m) => m.identifier === placement.identifier)?.contextWindow ?? null,
        response_timeout_ms: Math.max(20_000, Math.min(60_000, Math.round((measurements.find((m) => m.identifier === placement.identifier)?.latencyMs ?? 1000) * 6))),
      }).select("id").maybeSingle();
      if (insert.error) {
        continue;
      }
    } else {
      await supabase.from("ai_models").update({
        enabled: true,
        priority: placement.priority,
        capabilities_json: placement.capabilities,
        task_roles: placement.roles,
      }).eq("id", modelId);
    }

    // Prove the key serves it before any route can reach it.
    const live = await supabase.rpc("suly_service_get_active_provider_key", {
      p_provider_id: providerId,
      p_model_identifier: placement.identifier,
    });
    const liveRow = Array.isArray(live.data) ? live.data[0] : live.data;
    const served = !live.error && liveRow?.configured === true && typeof liveRow?.api_key === "string" && liveRow.api_key.length > 0;
    if (!served) {
      // The orphan guard: no key serves this identifier, so it does not stay enabled.
      await supabase.from("ai_models").update({ enabled: false, task_roles: [], routing_group: "disabled" }).eq("id", modelId);
      removed.push(placement.identifier);
      continue;
    }

    // The replacement goes into the slot and nothing else moves. Clearing the open row
    // for this job and position first is what makes that true: the order keeps one row
    // per slot instead of growing a second claimant beside the first.
    for (const role of placement.roles) {
      await supabase
        .from("suly_model_order")
        .delete()
        .eq("job", role)
        .eq("order_position", placement.priority)
        .is("active_until", null);
      await supabase.from("suly_model_order").insert({
        job: role,
        order_position: placement.priority,
        model_identifier: placement.identifier,
        provider_id: providerId,
        enabled: true,
        active_from: new Date().toISOString(),
        active_until: null,
        note: `placed by the automatic run for ${role}`,
      });
    }
    placed.push(placement.identifier);
  }

  if (removed.length > 0) {
    summary += ` Held back because no key served them: ${removed.join(", ")}.`;
  }
  if (placed.length === 0) {
    summary = `${provider.name}: the key was registered but no model could be served, so nothing is enabled and nothing will route to it.`;
  }

  const notice = await supabase.rpc("suly_service_record_placement_notice", {
    p_provider_id: providerId, p_provider_name: provider.name, p_key_label: keyLabel, p_mode: mode,
    p_placed: placed.length, p_skipped: plan.skipped.length, p_summary: summary,
    p_detail: { placements: plan.placements, skipped: plan.skipped, placed, removed, measured: measurements.length },
  });

  return jsonResponse({
    success: placed.length > 0,
    mode,
    summary,
    // Structured fields, so the sentence a person reads can be written from data
    // rather than parsed out of prose.
    key: { label: keyLabel, provider_name: provider.name, provider_id: providerId },
    measured_count: measurements.length,
    placed_models: plan.placements
      .filter((placement) => placed.includes(placement.identifier))
      .map((placement) => ({
        identifier: placement.identifier,
        roles: placement.roles,
        priority: placement.priority,
        latency_ms: placement.latencyMs,
        score: placement.score,
      })),
    skipped_models: plan.skipped,
    displaced,
    held_back: removed,
    notice_id: notice.error ? null : notice.data,
  }, 200);
}

Deno.serve(async (request: Request) => {
  const configuredOrigins = Deno.env.get("WEB_CORS_ORIGIN") ?? "";
  const preflight = handleCorsPreflight(request, configuredOrigins);
  if (preflight) return preflight;
  let response: Response;
  try {
    response = await handle(request);
  } catch (error) {
    console.error("provider-key-placement failed:", error instanceof Error ? error.message : "unknown");
    response = jsonResponse({ error: "Could not complete the placement run." }, 500);
  }
  return withCors(request, response, configuredOrigins);
});

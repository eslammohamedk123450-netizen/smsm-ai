// GET/POST /functions/v1/skills-catalog
//
// Returns the platform's skill catalog for the app's المهارات screen: every skill the registry
// knows, grouped by family, with availability computed from what this project actually has
// configured. The screen shows the same list the agent can call, so a skill that is not runnable
// here appears greyed out with the reason instead of disappearing.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { handleCorsPreflight, withCors } from "../_shared/cors.ts";
import { parseModelCapabilities } from "../_shared/model_capabilities.ts";
import { buildCatalogView, requiredConnectionToolkits, type CatalogProbe, type ConnectionState } from "./catalog.ts";
import { probeConnections, type RpcClient } from "./connections.ts";
import { parseProductMode } from "../_shared/skill_cost_gate.ts";
import { listUserVaultEntries } from "../_shared/user_vault.ts";

const ALLOWED_METHODS = "GET, POST, OPTIONS";
const VISION_CACHE_MS = 5 * 60_000;

let visionProbe: { value: boolean; at: number } | null = null;

function jsonResponse(req: Request, body: unknown, status = 200): Response {
  return withCors(
    req,
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    }),
    Deno.env.get("WEB_CORS_ORIGIN") ?? "",
    ALLOWED_METHODS,
  );
}

/** Does the enabled model pool hold a model that reads images? null when the check failed. */
async function probeVisionModel(): Promise<boolean | null> {
  if (visionProbe && Date.now() - visionProbe.at < VISION_CACHE_MS) return visionProbe.value;
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!url || !key) return null;
  try {
    const supabase = createClient(url, key, { auth: { persistSession: false } });
    const { data, error } = await supabase
      .from("ai_models")
      .select("capabilities_json")
      .eq("enabled", true)
      .limit(500);
    if (error) return null;
    const value = (data ?? []).some((row: { capabilities_json?: unknown }) =>
      parseModelCapabilities(row?.capabilities_json).vision
    );
    visionProbe = { value, at: Date.now() };
    return value;
  } catch {
    return null;
  }
}

/**
 * The caller's own connected accounts. The catalog is per person: GitHub, calendar and Drive run on
 * his account, so the answer depends on who is asking. Any failure here is "could not tell", never a
 * thrown request, because a page that does not render is worse than one that admits the gap.
 */
async function callerId(req: Request): Promise<{ service: any; userId: string } | null> {
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!url || !key) return null;
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  try {
    const service = createClient(url, key, { auth: { persistSession: false } });
    const { data } = await service.auth.getUser(token);
    const userId = data?.user?.id ?? null;
    return userId ? { service, userId } : null;
  } catch {
    return null;
  }
}

async function probeAccountConnections(caller: { service: any; userId: string } | null): Promise<Record<string, ConnectionState>> {
  if (!caller) return {};
  try {
    return await probeConnections(caller.service as unknown as RpcClient, caller.userId, requiredConnectionToolkits());
  } catch {
    return {};
  }
}

/** Which service slots the caller's vault holds, with the actions each allows. Never a value. */
async function probeVaultEntries(caller: { service: any; userId: string } | null): Promise<Array<{ slotKey: string; allowedActions: string[] }>> {
  if (!caller) return [];
  try {
    const entries = await listUserVaultEntries(caller.service, caller.userId);
    return entries.filter((entry) => entry.hasValue).map((entry) => ({ slotKey: entry.slotKey, allowedActions: entry.allowedActions }));
  } catch {
    return [];
  }
}

Deno.serve(async (req) => {
  const preflight = handleCorsPreflight(req, Deno.env.get("WEB_CORS_ORIGIN") ?? "", ALLOWED_METHODS);
  if (preflight) return preflight;
  if (req.method !== "GET" && req.method !== "POST") {
    return jsonResponse(req, { error: "method_not_allowed" }, 405);
  }

  const caller = await callerId(req);
  const [hasVisionModel, connections, vaultEntries] = await Promise.all([probeVisionModel(), probeAccountConnections(caller), probeVaultEntries(caller)]);
  // The product mode decides whether a metered skill is locked. A failed read is "free": the
  // stricter answer, so an unreachable database can never advertise a paid service as available.
  let productMode: "free" | "paid" = "free";
  try {
    const url = Deno.env.get("SUPABASE_URL") ?? "";
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (url && key) {
      const service = createClient(url, key, { auth: { persistSession: false } });
      const { data, error } = await service.rpc("suly_product_mode");
      if (!error) productMode = parseProductMode(Array.isArray(data) ? data[0] : data);
    }
  } catch {
    productMode = "free";
  }
  const probe: CatalogProbe = {
    // Names only. A catalog row never needs a secret's value, and it must never carry one.
    secretNames: Object.keys(Deno.env.toObject()),
    hasVisionModel,
    connections,
    vaultEntries,
    productMode,
  };
  return jsonResponse(req, buildCatalogView(probe));
});

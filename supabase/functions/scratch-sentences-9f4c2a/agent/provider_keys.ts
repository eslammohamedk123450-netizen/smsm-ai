// supabase/functions/ai-router/agent/provider_keys.ts
//
// Key rotation, wired to the machinery the database already has.
//
// ai_provider_keys holds every key of a provider, each with the models it serves and
// its own state. ai_provider_key_live holds which key serves each model right now, and
// the functions below move that pointer. The router used to fetch exactly one key per
// provider from suly_service_get_provider_api_key and never read any of it, so a second
// key for the same provider sat unused while the person was told to wait.
//
// What this module adds is the router's half: ask which key serves this model, and when
// a key refuses for a key-level reason, mark it so its models move to the next key.
//
// Two rules are load-bearing:
//   * the registry being empty is not an outage. suly_service_get_active_provider_key
//     returns configured = false, and the caller keeps the provider's legacy single key;
//   * only a key-level failure touches the key. A timeout or a malformed answer is the
//     model's problem, so the key stays live and the model keeps its place in the chain.

export type KeyFailureStatus = "rate_limited" | "quota_exhausted" | "auth_failed" | "unhealthy";

export interface KeyFailure {
  status: KeyFailureStatus;
  cooldownSeconds: number;
}

export interface ResolvedModelKey {
  /** False when the registry has no rows for this provider, so the legacy key applies. */
  configured: boolean;
  keyId?: string;
  apiKey?: string;
  /** True when the provider has keys but every one of them is cooling down or exhausted. */
  exhausted: boolean;
}

/**
 * Whether a failed attempt was the key's fault rather than the model's. An auth
 * refusal, a payment refusal or a rate limit is the key's; a timeout, an empty
 * answer or a malformed one is not.
 */
export function isKeyLevelFailure(errorCode: string | null | undefined): boolean {
  if (!errorCode) return false;
  const code = errorCode.toLowerCase();
  return (
    code.includes("401") ||
    code.includes("402") ||
    code.includes("403") ||
    code.includes("429") ||
    code.includes("invalid_api_key") ||
    code.includes("insufficient_quota") ||
    code.includes("quota")
  );
}

/**
 * What state to put a key in, and for how long to leave it there. A per-minute limit
 * clears in a minute; a daily cap needs hours; a dead or unpaid key needs a day before
 * anything asks it again. These are the statuses the database accepts.
 */
export function keyFailureFor(errorCode: string | null | undefined): KeyFailure {
  const code = (errorCode ?? "").toLowerCase();
  if (code.includes("429") || code.includes("rate_limit")) {
    return { status: "rate_limited", cooldownSeconds: 60 };
  }
  if (
    code.includes("402") ||
    code.includes("insufficient_quota") ||
    code.includes("quota") ||
    code.includes("per_day") ||
    code.includes("perday")
  ) {
    return { status: "quota_exhausted", cooldownSeconds: 6 * 60 * 60 };
  }
  if (code.includes("401") || code.includes("403") || code.includes("invalid_api_key")) {
    return { status: "auth_failed", cooldownSeconds: 24 * 60 * 60 };
  }
  return { status: "unhealthy", cooldownSeconds: 5 * 60 };
}

/**
 * Which key serves this model right now, and its secret. Never logs the secret.
 * A provider with no registry rows returns configured = false so the caller falls
 * back to the single legacy key.
 */
export async function resolveModelKey(
  supabase: any,
  providerId: number,
  modelIdentifier: string,
): Promise<ResolvedModelKey> {
  const { data, error } = await supabase.rpc("suly_service_get_active_provider_key", {
    p_provider_id: providerId,
    p_model_identifier: modelIdentifier,
  });
  if (error) return { configured: false, exhausted: false };
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || row.configured !== true) return { configured: false, exhausted: false };
  const apiKey = typeof row.api_key === "string" ? row.api_key : "";
  const keyId = typeof row.key_id === "string" ? row.key_id : undefined;
  if (!apiKey || !keyId) return { configured: true, exhausted: true };
  return { configured: true, keyId, apiKey, exhausted: false };
}

/**
 * Mark a key that refused, and let its models move to the next key. The database does
 * the move: every model whose live pointer names this key is re-pointed in the same
 * call, which is what "a key that stops hands its models to another key" means.
 */
export async function recordKeyFailure(
  supabase: any,
  keyId: string,
  modelIdentifier: string,
  errorCode: string | null,
  detail: string,
): Promise<void> {
  const failure = keyFailureFor(errorCode);
  await supabase.rpc("suly_service_apply_provider_key_failure", {
    p_key_id: keyId,
    p_model_identifier: modelIdentifier,
    p_status: failure.status,
    p_code: (errorCode ?? "error").slice(0, 80),
    p_detail: detail.slice(0, 400),
    p_switches: true,
    p_cooldown_seconds: failure.cooldownSeconds,
  });
}

/**
 * Spread load across the keys that serve the same model.
 *
 * The registry keeps one live pointer per model, and advancing it is how a second key
 * for the same provider gets used at all. Called after a successful answer, so the next
 * request for this model goes to the next key in the group: with two keys the model's
 * 20-a-day allowance becomes 40, and neither key is squeezed while the other sits idle.
 * A failure already advances through suly_service_apply_provider_key_failure, so the
 * exception path and the normal path use the same pointer and cannot disagree.
 */
export async function spreadToNextKey(
  supabase: any,
  keyId: string,
  modelIdentifier: string,
): Promise<void> {
  await supabase.rpc("suly_service_advance_provider_key", {
    p_key_id: keyId,
    p_model_identifier: modelIdentifier,
  });
}

/**
 * A short strike for a failure the classifier does not name.
 *
 * Rotation spends a key's allowance in strict order, so a key that is dead in a way
 * 401/402/403/429 does not describe would otherwise keep receiving work and keep
 * failing. This puts such a key on a two-minute cooldown without touching the model, and
 * the next rotation skips it because the pointer only lands on a key that is not
 * cooling. It does not switch the pointer itself: the model stays where it is and the
 * next good answer moves it on.
 */
export const TROUBLE_COOLDOWN_SECONDS = 120;

export async function recordKeyTrouble(
  supabase: any,
  keyId: string,
  modelIdentifier: string,
  errorCode: string | null,
  detail: string,
): Promise<void> {
  await supabase.rpc("suly_service_apply_provider_key_failure", {
    p_key_id: keyId,
    p_model_identifier: modelIdentifier,
    p_status: "unhealthy",
    p_code: (errorCode ?? "error").slice(0, 80),
    p_detail: detail.slice(0, 400),
    p_switches: false,
    p_cooldown_seconds: TROUBLE_COOLDOWN_SECONDS,
  });
}

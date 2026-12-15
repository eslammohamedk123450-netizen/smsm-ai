import { getSupabaseAdmin } from "../_shared/supabase_admin.ts";
import {
  classifyProviderCallError,
  KEY_STATUS_FOR_KIND,
  type ClassifiedFailure,
} from "../_shared/provider_key_rotation.ts";

// The router's side of key rotation: ask the registry which key is live for this
// model, and when a call fails for a key reason, mark the key and hand back the
// next one. Providers with no registered keys keep using their single legacy key,
// so this layer switches on provider by provider.

export type ResolvedProviderKey = {
  keyId: string | null;
  apiKey: string;
  consecutiveFailures: number;
};

type ActiveKeyRow = {
  configured: boolean;
  key_id: string | null;
  api_key: string | null;
  consecutive_failures: number | null;
};

async function legacyProviderKey(providerId: number): Promise<ResolvedProviderKey | null> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("suly_service_get_provider_api_key", { p_provider_id: providerId });
  if (error || typeof data !== "string" || data.length === 0) return null;
  return { keyId: null, apiKey: data, consecutiveFailures: 0 };
}

/**
 * The key that should serve this model right now.
 *  - registry empty for the provider  -> the provider's single legacy key
 *  - registry present, chain exhausted -> null (the caller reports the provider
 *    as unavailable; falling back to the legacy key would retry a dead credential)
 */
export async function resolveProviderKeyForModel(
  providerId: number,
  modelIdentifier: string,
): Promise<ResolvedProviderKey | null> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("suly_service_get_active_provider_key", {
    p_provider_id: providerId,
    p_model_identifier: modelIdentifier,
  });
  if (error) {
    // The rotation schema is not deployed yet (or the call failed): stay on the
    // legacy single key rather than dropping the provider.
    return await legacyProviderKey(providerId);
  }
  const row = (Array.isArray(data) ? data[0] : data) as ActiveKeyRow | null | undefined;
  if (!row) return await legacyProviderKey(providerId);
  if (row.configured === false) return await legacyProviderKey(providerId);
  if (!row.key_id || typeof row.api_key !== "string" || row.api_key.length === 0) return null;

  return {
    keyId: row.key_id,
    apiKey: row.api_key,
    consecutiveFailures: Math.max(0, Number(row.consecutive_failures) || 0),
  };
}

/**
 * Records a key-level failure and returns the next key for that model, or null
 * when the chain is exhausted. The status, the cooldown and the decision to move
 * come from the shared policy, so the router and the prober never disagree.
 */
export async function advanceProviderKey(
  providerId: number,
  modelIdentifier: string,
  failedKeyId: string,
  failure: ClassifiedFailure,
): Promise<ResolvedProviderKey | null> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.rpc("suly_service_apply_provider_key_failure", {
    p_key_id: failedKeyId,
    p_model_identifier: modelIdentifier,
    p_status: KEY_STATUS_FOR_KIND[failure.kind] ?? "unhealthy",
    p_code: failure.code,
    p_detail: failure.detail,
    p_switches: failure.switches,
    p_cooldown_seconds: failure.cooldownSeconds,
  });
  if (error) return null;
  const nextKeyId = typeof data === "string" && data.length > 0 ? data : null;
  if (!nextKeyId) return null;

  const { data: secret, error: secretError } = await supabase.rpc("suly_service_get_provider_key_secret", {
    p_key_id: nextKeyId,
  });
  if (secretError || typeof secret !== "string" || secret.length === 0) return null;
  return { keyId: nextKeyId, apiKey: secret, consecutiveFailures: 0 };
}

/** True when this error is the key's fault and the policy says to move on. */
export function keyFailureFromError(
  errorText: string,
  keyId: string | null,
  apiKey: string,
  repeatCount: number,
): ClassifiedFailure | null {
  if (!keyId) return null;
  const failure = classifyProviderCallError(errorText, repeatCount, [apiKey]);
  if (!failure || !failure.switches) return null;
  return failure;
}

/** Kept next to the resolver so a caller can test the classification alone. */
export { classifyProviderCallError };

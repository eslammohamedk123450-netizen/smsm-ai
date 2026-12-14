// A chat provider whose key the person keeps in their vault.
//
// The rotation registry is where the platform's own provider keys live: it picks a live key per
// model, marks a dead one and hands back the next. The vault is where a person's own keys live, and
// until now nothing in the model path read it except the gateway. That left the adopted OpenRouter,
// Gemini and Groq keys sitting in the vault with no request to spend them on.
//
// This module closes that gap without changing the default: it is only consulted when the registry
// has no live key for the provider, so the platform's keys keep serving and the person's key is the
// fallback. A vault key carries no registry id (`keyId: null`), so a failed call with one never
// marks a platform key unhealthy and never moves a pointer - the same rule the gateway follows.
//
// The value is never logged, never returned from a tool and never put in a prompt: it goes from the
// vault into one outbound request and stays there.
import { SERVICE_SLOTS, serviceKeyChain, type ServiceSlot } from "../_shared/service_keys.ts";
import type { ResolvedProviderKey } from "./provider_keys.ts";

type ProviderLike = { provider_type?: string | null; base_url?: string | null };

/**
 * The vault family that can serve a provider, or null for one whose keys live only in the registry.
 *
 * The provider type is the first answer because the row always carries one. The base URL is the
 * second, for a row typed `custom` that points at a known provider.
 */
export function vaultSlotForProvider(provider: ProviderLike): ServiceSlot | null {
  const type = (provider.provider_type ?? "").trim().toLowerCase();
  if (type === "openrouter") return SERVICE_SLOTS.modelsOpenrouter;
  if (type === "google_ai" || type === "gemini") return SERVICE_SLOTS.modelsGemini;
  if (type === "groq") return SERVICE_SLOTS.modelsGroq;

  const base = (provider.base_url ?? "").trim().toLowerCase();
  if (!base) return null;
  if (base.includes("openrouter.ai")) return SERVICE_SLOTS.modelsOpenrouter;
  if (base.includes("generativelanguage.googleapis.com")) return SERVICE_SLOTS.modelsGemini;
  if (base.includes("api.groq.com")) return SERVICE_SLOTS.modelsGroq;
  return null;
}

/**
 * The person's own key for this provider, or null when they have none to lend.
 *
 * Null is not an error and is not reported: the provider simply has no key for this turn, exactly
 * as it would if the registry were empty.
 */
export async function resolveVaultProviderKey(
  client: unknown,
  userId: string,
  provider: ProviderLike,
): Promise<ResolvedProviderKey | null> {
  if (!client || !userId) return null;
  const slot = vaultSlotForProvider(provider);
  if (!slot) return null;
  try {
    const chain = await serviceKeyChain(client, userId, slot);
    const resolved = await chain.next();
    if (!resolved?.key) return null;
    return { keyId: null, apiKey: resolved.key, consecutiveFailures: 0 };
  } catch {
    return null;
  }
}

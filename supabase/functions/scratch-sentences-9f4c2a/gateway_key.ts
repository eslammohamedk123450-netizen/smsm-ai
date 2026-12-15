// The model gateway's key: one key for one gateway, read from the person's vault like every other
// service key.
//
// The gateway is an ordinary provider row, so its calls take the ordinary candidate path: the
// provider's base_url, a model row, the same stream reader, the same attempt recording. Only where
// the key comes from differs. It comes from the `models` slot in the vault instead of the
// provider-key rotation registry, because that registry exists to swap a dead key for the next one
// and this is one key for one gateway that the person replaces himself.
//
// Two consequences follow from that, and both are wanted:
//  - A gateway attempt carries no registry key id, so `keyFailureFromError` refuses to classify a
//    failure for it. A failing gateway call therefore never marks a key unhealthy, never moves a
//    pointer and never hops to another key.
//  - When the slot, the grant or the value is not there, the gateway's models drop out of the
//    candidate pool and the ordinary models serve the turn. A missing gateway key is not an error
//    to report and must never take chat down.
import { SERVICE_SLOTS, resolveServiceKey } from "../_shared/service_keys.ts";
import { PLATFORM_OWNER_USER_ID } from "../_shared/error_report.ts";

export type GatewayKey = { keyId: null; apiKey: string; consecutiveFailures: 0 };

type EnvReader = { get: (key: string) => string | undefined };

/** The gateway's base URL, as the provider row carries it. */
const DEFAULT_GATEWAY_BASE_URL = "https://api.suly.cloud/v1";

function normalizedUrl(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\/+$/, "").toLowerCase();
}

/**
 * The base URL that marks the gateway. `MODEL_GATEWAY_BASE_URL` overrides it for a gateway that
 * ever moves; nothing has to be set for the one that exists today.
 */
export function gatewayBaseUrl(env: EnvReader = Deno.env): string {
  return normalizedUrl(env.get("MODEL_GATEWAY_BASE_URL") ?? DEFAULT_GATEWAY_BASE_URL);
}

/**
 * The provider ids that are the model gateway, from `MODEL_GATEWAY_PROVIDER_ID`.
 *
 * A list, not a single id, so a second gateway row can be added without a code change. Empty when
 * the variable is unset or holds nothing usable, which leaves the gateway wiring inert: every
 * provider keeps resolving its key the way it does today.
 */
export function gatewayProviderIds(env: EnvReader = Deno.env): number[] {
  const raw = env.get("MODEL_GATEWAY_PROVIDER_ID") ?? "";
  return raw
    .split(",")
    .map((part) => Number(part.trim()))
    .filter((id) => Number.isInteger(id) && id > 0);
}

/**
 * Whether this provider is the gateway.
 *
 * The provider row itself says so, by its base URL, so the row that the models migration writes is
 * enough on its own: no secret to set, nothing to remember. `MODEL_GATEWAY_PROVIDER_ID` still wins
 * when it is set, for a gateway whose address does not identify it.
 */
export function isGatewayProvider(
  provider: { id: number; base_url: string | null },
  env: EnvReader = Deno.env,
): boolean {
  const ids = gatewayProviderIds(env);
  if (ids.length > 0) return ids.includes(provider.id);
  const base = normalizedUrl(provider.base_url);
  return base !== "" && base === gatewayBaseUrl(env);
}

/**
 * The account that pays for the gateway lane.
 *
 * The gateway bills the owner's own account, so only his requests may be offered its models. Nobody
 * else is refused or told anything: their pool simply does not contain them, and the turn runs on
 * the free models exactly as it would without the gateway.
 */
const GATEWAY_OWNER_USER_ID = PLATFORM_OWNER_USER_ID;

export function mayUseGateway(userId: string | null | undefined): boolean {
  return (userId ?? "").trim().toLowerCase() === GATEWAY_OWNER_USER_ID;
}

/**
 * Whether this provider's models may enter the pool for this caller.
 *
 * True for every provider that is not the gateway, so nothing else changes. For the gateway it is
 * true only for the owner. A false answer means the models are dropped exactly as they are when the
 * key is missing: no error, no refusal, no mention of the model or the provider in anything a person
 * reads.
 */
export function gatewayModelsAllowedFor(
  provider: { id: number; base_url: string | null },
  userId: string | null | undefined,
  env: EnvReader = Deno.env,
): boolean {
  if (!isGatewayProvider(provider, env)) return true;
  return mayUseGateway(userId);
}

/**
 * The gateway key for this person, or null when there is none to use.
 *
 * Null is not a failure: the caller keeps the turn on the ordinary model path.
 */
export async function resolveGatewayKey(
  client: unknown,
  userId: string,
  env: EnvReader = Deno.env,
): Promise<GatewayKey | null> {
  if (!client || !userId) return null;
  const resolved = await resolveServiceKey(client, userId, SERVICE_SLOTS.models, env);
  if (!resolved?.key) return null;
  return { keyId: null, apiKey: resolved.key, consecutiveFailures: 0 };
}

import { SERVICE_SLOTS } from "../_shared/service_keys.ts";
import { gatewayModelsAllowedFor, gatewayProviderIds, isGatewayProvider, mayUseGateway, resolveGatewayKey } from "./gateway_key.ts";

// A stand-in for the Supabase client: it answers `suly_service_vault_use_secret` the way the vault
// RPC does, and records what it was asked for.
function vaultClient(value: string | null, calls: string[] = []) {
  return {
    rpc: (name: string, args: Record<string, unknown>) => {
      calls.push(`${name}|${args.p_slot_key}|${args.p_action_key}|${args.p_user_id}`);
      if (value === null) return Promise.resolve({ data: null, error: { message: "permission_required" } });
      return Promise.resolve({ data: value, error: null });
    },
  };
}

const env = (values: Record<string, string>) => ({ get: (key: string) => values[key] });

Deno.test("the models slot is the model gateway, read, with no second way in", () => {
  const slot = SERVICE_SLOTS.models;
  if (slot.slotKey !== "model-gateway") throw new Error(`slot key is ${slot.slotKey}`);
  if (slot.actionKey !== "read") throw new Error(`action key is ${slot.actionKey}`);
  if (slot.attempts.length !== 1) throw new Error(`expected one attempt, got ${slot.attempts.length}`);
  if (slot.attempts[0].slotKey !== "model-gateway" || slot.attempts[0].actionKey !== "read") {
    throw new Error("attempt does not point at model-gateway/read");
  }
  if (slot.env.length !== 0) throw new Error("the gateway slot must not fall back to the environment");
});

Deno.test("the gateway provider ids come from the environment when it names them", () => {
  const ids = gatewayProviderIds(env({ MODEL_GATEWAY_PROVIDER_ID: "7, 9 ,,0,-2,abc" }));
  if (ids.length !== 2 || ids[0] !== 7 || ids[1] !== 9) throw new Error(`parsed ${JSON.stringify(ids)}`);
  if (gatewayProviderIds(env({})).length !== 0) throw new Error("unset variable must yield no ids");
});

Deno.test("the provider row identifies the gateway by its own base URL", () => {
  const gateway = { id: 4, base_url: "https://api.suly.cloud/v1" };
  const gatewaySlash = { id: 5, base_url: "https://api.suly.cloud/v1/" };
  const gemini = { id: 2, base_url: "https://generativelanguage.googleapis.com/v1beta/openai" };
  const none = { id: 6, base_url: null };
  if (isGatewayProvider(gateway, env({})) !== true) throw new Error("the gateway URL should be the gateway");
  if (isGatewayProvider(gatewaySlash, env({})) !== true) throw new Error("a trailing slash should not matter");
  if (isGatewayProvider(gemini, env({})) !== false) throw new Error("Gemini is not the gateway");
  if (isGatewayProvider(none, env({})) !== false) throw new Error("a provider with no URL is not the gateway");
  const moved = env({ MODEL_GATEWAY_BASE_URL: "https://gw.example.com/v1" });
  if (isGatewayProvider({ id: 9, base_url: "https://gw.example.com/v1" }, moved) !== true) {
    throw new Error("the override URL should identify the gateway");
  }
  if (isGatewayProvider(gateway, moved) !== false) throw new Error("the old URL is not the gateway once overridden");
  const byId = env({ MODEL_GATEWAY_PROVIDER_ID: "7" });
  if (isGatewayProvider({ id: 7, base_url: null }, byId) !== true) throw new Error("an explicit id should win");
  if (isGatewayProvider(gateway, byId) !== false) throw new Error("an explicit id should exclude the URL match");
});

Deno.test("the gateway key is read through the vault with the slot and action", async () => {
  const calls: string[] = [];
  const key = await resolveGatewayKey(vaultClient("gw-live-key", calls), "user-1", env({}));
  if (!key) throw new Error("expected a key");
  if (key.apiKey !== "gw-live-key") throw new Error("wrong key value");
  if (key.keyId !== null) throw new Error("a gateway key must carry no registry key id");
  if (key.consecutiveFailures !== 0) throw new Error("a gateway key has no failure count");
  if (calls.length !== 1) throw new Error(`expected one vault call, got ${calls.length}`);
  if (calls[0] !== "suly_service_vault_use_secret|model-gateway|read|user-1") throw new Error(`called ${calls[0]}`);
});

Deno.test("no gateway key in the vault stays null even when an env key is set", async () => {
  const calls: string[] = [];
  const key = await resolveGatewayKey(
    vaultClient(null, calls),
    "user-1",
    env({ MODEL_GATEWAY_API_KEY: "env-gateway-key" }),
  );
  if (key !== null) throw new Error("the gateway must not fall back to an environment key");
  if (calls.length !== 1) throw new Error("it should still have asked the vault once");
});

Deno.test("no user or no client means no gateway key and no vault call", async () => {
  const calls: string[] = [];
  if (await resolveGatewayKey(vaultClient("k", calls), "", env({})) !== null) throw new Error("empty user must resolve null");
  if (await resolveGatewayKey(null, "user-1", env({})) !== null) throw new Error("no client must resolve null");
  if (calls.length !== 0) throw new Error("nothing should have been asked");
});

const GATEWAY_ROW = { id: 5, base_url: "https://api.suly.cloud/v1" };
const GEMINI_ROW = { id: 2, base_url: "https://generativelanguage.googleapis.com/v1beta/openai" };
const OWNER = "f980820b-f59d-453c-9df8-2b9afc695c74";

Deno.test("only the owner's requests are ever offered the gateway's models", () => {
  // The predicate the router uses to drop a provider's models from the pool. False here means the
  // models are gone before selection, exactly as they are when the key is missing: no error, no
  // refusal, and the turn runs on the free models.
  if (gatewayModelsAllowedFor(GATEWAY_ROW, OWNER, env({})) !== true) throw new Error("the owner must get the gateway");
  if (gatewayModelsAllowedFor(GATEWAY_ROW, OWNER.toUpperCase(), env({})) !== true) throw new Error("the id is matched case-insensitively");
  if (gatewayModelsAllowedFor(GATEWAY_ROW, ` ${OWNER} `, env({})) !== true) throw new Error("surrounding space must not lock him out");
  if (gatewayModelsAllowedFor(GATEWAY_ROW, "d3bf43e3-2032-4b96-90cf-e5328dff58e7", env({})) !== false) {
    throw new Error("another account must never be offered the gateway");
  }
  if (gatewayModelsAllowedFor(GATEWAY_ROW, "", env({})) !== false) throw new Error("no caller is not the owner");
  if (gatewayModelsAllowedFor(GATEWAY_ROW, null, env({})) !== false) throw new Error("a null caller is not the owner");
  // Every other provider is untouched, whoever is asking.
  if (gatewayModelsAllowedFor(GEMINI_ROW, "d3bf43e3-2032-4b96-90cf-e5328dff58e7", env({})) !== true) {
    throw new Error("a non-gateway provider must stay available to everyone");
  }
  if (mayUseGateway("someone-else") !== false) throw new Error("mayUseGateway must refuse another id");
});

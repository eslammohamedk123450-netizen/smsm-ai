// A resting key is not a removed key, and the two questions keep different answers.
//
// The order's gate (suly_model_is_keyed) asks whether a model has a key that can serve it at all, so
// a key on a short trouble cooldown counts - otherwise a model vanishes from the order and from the
// pool while its key rests. The router's key path (suly_service_get_active_provider_key) asks for a
// key to spend right now, so it keeps the cooldown clause and never hands out a resting key. These
// assertions read the SQL itself, so the difference cannot be collapsed by editing one of them.
import { assert } from "jsr:@std/assert";

const read = (path: string) => Deno.readTextFile(new URL(path, import.meta.url));

const migration = await read("../../../migrations/20261215060000_key_resting_state_is_not_a_removal.sql");
const rollback = await read("../../../rollbacks/20261215060000_key_resting_state_is_not_a_removal_rollback.sql");
const routerKeys = await read("../../../migrations/20261209233000_provider_key_rotation.sql");

function body(sql: string, fn: string): string {
  const at = sql.indexOf(`function public.${fn}`);
  assert(at > 0, `${fn} is not defined`);
  const start = sql.indexOf("$$", at);
  const end = sql.indexOf("$$", start + 2);
  assert(start > 0 && end > start, `${fn} has no body`);
  return sql.slice(start, end);
}

Deno.test("the order's gate does not drop a model because its key is resting", () => {
  const orderGate = body(migration, "suly_model_is_keyed");
  assert(!orderGate.includes("cooldown_until"), "the order gate filters on cooldown again, so a resting key removes the model");
  // It still answers the real question: a disabled key never counts, and the model must be listed.
  assert(orderGate.includes("status <> 'disabled'"), "a disabled key would now resolve the model");
  assert(orderGate.includes("any (k.models)"), "the model no longer has to be listed on the key");
  // The gateway's own host is keyed by the provider row, as before.
  assert(orderGate.includes("suly.cloud"), "the suly.cloud fallback is gone");
});

Deno.test("the migration does not touch the key the router spends", () => {
  // The two questions have different answers, and this file may only change the first. The spend
  // side keeps its own rule - never hand out a resting key - so the migration must not redefine it.
  assert(
    !migration.includes("function public.suly_service_get_active_provider_key"),
    "the migration redefines the router's key path; a cooling key could reach a provider",
  );
  // The tree's copy of the spend-side function is older than the live one (it predates the cooldown
  // rule), which is why this asserts separation rather than text: the live body carries the clause
  // and is not in this repository, and a test that read the tree would be guarding the wrong file.
  assert(routerKeys.includes("suly_service_get_active_provider_key"), "the spend-side function's migration is missing");
});

Deno.test("the rollback restores the cooldown clause the migration removed", () => {
  const restored = body(rollback, "suly_model_is_keyed");
  assert(restored.includes("cooldown_until"), "the rollback does not restore the previous behaviour");
});

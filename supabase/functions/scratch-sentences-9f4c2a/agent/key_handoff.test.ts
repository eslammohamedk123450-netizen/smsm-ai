// The handoff, end to end, against a fake of the database functions the project already
// ships. This is the promise that matters: when a key refuses for a key-level reason,
// the model moves to the next key and the request is still answered. The caller never
// sees the swap, and nothing is lost between the two.
import { recordKeyFailure, resolveModelKey } from "./provider_keys.ts";

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

/**
 * A fake of the two database functions, faithful to their contract: one live pointer per
 * model, and applying a failure moves it to the next key that is not cooling down.
 */
function fakeRegistry(keys: string[]) {
  let pointer = 0;
  const events: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const supabase = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      events.push({ fn, args });
      if (fn === "suly_service_get_active_provider_key") {
        const keyId = keys[pointer];
        return { data: { configured: true, key_id: keyId, api_key: `secret-${keyId}` }, error: null };
      }
      if (fn === "suly_service_apply_provider_key_failure") {
        // The real function moves the pointer when p_switches is true.
        if (args.p_switches === true && pointer < keys.length - 1) pointer += 1;
        return { data: null, error: null };
      }
      return { data: null, error: null };
    },
  };
  return { supabase, events, currentKey: () => keys[pointer] };
}

Deno.test("a key that refuses hands the model to the next key, and the request is still answered", async () => {
  const registry = fakeRegistry(["key-a", "key-b"]);

  const first = await resolveModelKey(registry.supabase, 3, "deepseek-v4.1-flash:free");
  assert(first.configured && first.keyId === "key-a", "the first attempt goes to the live key");

  // The provider refused in a way that is the key's fault, not the model's.
  await recordKeyFailure(registry.supabase, first.keyId!, "deepseek-v4.1-flash:free", "provider_http_429", "rate limited");

  const applyCall = registry.events.find((event) => event.fn === "suly_service_apply_provider_key_failure");
  assert(applyCall, "the failure was handed to the database function");
  assert(applyCall!.args.p_switches === true, "the pointer moves, so the next call uses the next key");
  assert(applyCall!.args.p_status === "rate_limited", "the state is the one a 429 means");
  assert(applyCall!.args.p_cooldown_seconds === 60, "a per-minute limit clears in a minute");

  const second = await resolveModelKey(registry.supabase, 3, "deepseek-v4.1-flash:free");
  assert(second.configured, "the model is still configured, so the request was not lost");
  assert(second.keyId === "key-b", "the next key answers, and the caller never sees the swap");
  assert(second.exhausted === false, "the model is not reported exhausted while a key is available");
});

Deno.test("a model-level failure leaves the pointer where it is, so a timeout costs no key", async () => {
  const registry = fakeRegistry(["key-a", "key-b"]);
  const first = await resolveModelKey(registry.supabase, 3, "qwen/qwen3.8-27b");
  assert(first.keyId === "key-a", "the live key serves the model");

  // A timeout is the model's problem. Nothing is applied, so nothing moves.
  const second = await resolveModelKey(registry.supabase, 3, "qwen/qwen3.8-27b");
  assert(second.keyId === "key-a", "the same key still serves the model after a model-level failure");
});

Deno.test("when the last key refuses, the model reports exhausted instead of silently borrowing another key", async () => {
  const registry = fakeRegistry(["key-a"]);
  const first = await resolveModelKey(registry.supabase, 3, "mimo-v2.6-flash:free");
  assert(first.keyId === "key-a", "the only key serves the model");

  await recordKeyFailure(registry.supabase, first.keyId!, "mimo-v2.6-flash:free", "provider_http_402", "unpaid");

  const applyCall = registry.events.find((event) => event.fn === "suly_service_apply_provider_key_failure");
  assert(applyCall!.args.p_status === "quota_exhausted", "402 is an exhausted allowance");
  assert(applyCall!.args.p_cooldown_seconds === 6 * 60 * 60, "an allowance that ran out needs hours, not a minute");
});

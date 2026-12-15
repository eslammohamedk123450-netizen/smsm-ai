// Tests for the pure half of key rotation. The database half is exercised by
// suly_service_get_active_provider_key and suly_service_apply_provider_key_failure,
// which the project already ships; what is tested here is the decision of which
// failures belong to the key and how long a key should sit out.
import { isKeyLevelFailure, keyFailureFor } from "./provider_keys.ts";

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

Deno.test("a key-level refusal is the key's fault", () => {
  assert(isKeyLevelFailure("provider_http_429"), "429 is the key's allowance, not the model's answer");
  assert(isKeyLevelFailure("provider_http_401"), "401 is a dead credential");
  assert(isKeyLevelFailure("provider_http_402"), "402 is an unpaid account");
  assert(isKeyLevelFailure("provider_http_403"), "403 is a refused credential");
  assert(isKeyLevelFailure("invalid_api_key"), "an invalid key is the key's problem");
  assert(isKeyLevelFailure("insufficient_quota"), "an exhausted quota is the key's problem");
});

Deno.test("a model-level failure leaves the key alone", () => {
  assert(!isKeyLevelFailure("model_timeout"), "a timeout says nothing about the key");
  assert(!isKeyLevelFailure("empty_response"), "an empty answer is the model's");
  assert(!isKeyLevelFailure("invalid_agent_decision"), "a malformed answer is the model's");
  assert(!isKeyLevelFailure("provider_error"), "a generic provider error does not condemn the key");
  assert(!isKeyLevelFailure(null), "no code, no key failure");
  assert(!isKeyLevelFailure(""), "an empty code is not a key failure");
});

Deno.test("a rate limit sits out a minute, not a day", () => {
  const failure = keyFailureFor("provider_http_429");
  assert(failure.status === "rate_limited", "a per-minute limit is a rate limit");
  assert(failure.cooldownSeconds === 60, "a minute is enough for a per-minute limit to clear");
});

Deno.test("a daily cap sits out hours so the next request does not burn another call", () => {
  const failure = keyFailureFor("GenerateRequestsPerDayPerProjectPerModel-FreeTier");
  assert(failure.status === "quota_exhausted", "a daily cap is an exhausted quota");
  assert(failure.cooldownSeconds === 6 * 60 * 60, "hours, not a minute");
  assert(keyFailureFor("provider_http_402").status === "quota_exhausted", "an unpaid account is the same state");
});

Deno.test("a dead or unpaid key waits a day before anything asks it again", () => {
  const failure = keyFailureFor("provider_http_403");
  assert(failure.status === "auth_failed", "a refused credential is an auth failure");
  assert(failure.cooldownSeconds === 24 * 60 * 60, "a day, not a minute");
});

Deno.test("an unknown failure cools the key briefly and keeps a status the database accepts", () => {
  const failure = keyFailureFor("something_new");
  const allowed = ["active", "quota_exhausted", "auth_failed", "rate_limited", "unhealthy", "disabled"];
  assert(failure.status === "unhealthy", "an unknown failure is not a death sentence");
  assert(allowed.includes(failure.status), "the status must be one the database accepts");
  assert(failure.cooldownSeconds === 5 * 60, "a short cooldown keeps the key in the rotation");
});

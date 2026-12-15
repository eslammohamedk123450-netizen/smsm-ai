import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyProbeAnswer,
  classifyProviderCallError,
  classifyProviderResponse,
  coversModel,
  describeKeyState,
  KEY_FAILURE_POLICY,
  MAX_KEY_HOPS_PER_ATTEMPT,
  nextKeyAfter,
  orderKeyChain,
  parseProviderModelList,
  probeRequestFor,
  redactSecrets,
  selectKeyForModel,
} from "./provider_key_rotation.ts";

const now = Date.parse("2026-12-09T22:00:00Z");

function key(overrides = {}) {
  return {
    id: "k1",
    provider_id: 1,
    label: "جيميل ١",
    models: [],
    priority: 100,
    status: "active",
    cooldown_until: null,
    consecutive_failures: 0,
    created_at: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

test("a healthy answer keeps the key live", () => {
  const verdict = classifyProbeAnswer({
    httpStatus: 200,
    body: JSON.stringify({ data: [{ id: "gpt-5" }, { id: "gpt-5-mini" }] }),
  });
  assert.equal(verdict.kind, "ok");
  assert.equal(verdict.switches, false);
  assert.equal(verdict.modelCount, 2);
});

test("an exhausted quota moves the pointer on the first failure", () => {
  const verdict = classifyProviderResponse({
    httpStatus: 429,
    body: JSON.stringify({ error: { type: "insufficient_quota", message: "You exceeded your current quota." } }),
  });
  assert.equal(verdict.kind, "quota_exhausted");
  assert.equal(verdict.switches, true);
  assert.ok(verdict.cooldownSeconds >= 60);
});

test("a tokens-per-minute 413 moves the chain instead of charging the model", () => {
  // Groq's body for the failure that restricted gpt-oss-safeguard-20b at 15:17:
  // a 413 whose cause is this key's per-minute ceiling.
  const verdict = classifyProviderResponse({
    httpStatus: 413,
    body: JSON.stringify({
      error: {
        message:
          "Request too large for model `openai/gpt-oss-safeguard-20b` in organization `org_x` on tokens per minute (TPM): Limit 8000, Requested 9240, please reduce your message size.",
        type: "tokens",
        code: "rate_limit_exceeded",
      },
    }),
  });
  assert.equal(verdict.kind, "rate_limited");
  assert.equal(verdict.switches, true);
  assert.ok(verdict.cooldownSeconds > 0);
});

test("a 413 with no rate marker is our oversized request and moves nothing", () => {
  const verdict = classifyProviderResponse({
    httpStatus: 413,
    body: JSON.stringify({ error: { message: "Request too large for model: context length exceeded." } }),
  });
  assert.equal(verdict.switches, false);
});

test("a plain rate limit is not mistaken for an exhausted quota", () => {
  const verdict = classifyProviderResponse({
    httpStatus: 429,
    body: JSON.stringify({ error: { message: "Rate limit reached for requests per minute." } }),
  });
  assert.equal(verdict.kind, "rate_limited");
  assert.equal(verdict.switches, true);
  assert.ok(verdict.cooldownSeconds < KEY_FAILURE_POLICY.quota_exhausted.cooldownSeconds);
});

test("a revoked key is an auth failure and switches at once", () => {
  for (const body of [
    JSON.stringify({ error: { code: "invalid_api_key", message: "Incorrect API key provided." } }),
    JSON.stringify({ error: { message: "API key not valid. Please pass a valid API key." } }),
  ]) {
    const verdict = classifyProviderResponse({ httpStatus: 400, body });
    assert.equal(verdict.kind, "auth_failed");
    assert.equal(verdict.switches, true);
  }
  assert.equal(classifyProviderResponse({ httpStatus: 401, body: "" }).kind, "auth_failed");
});

test("a provider outage does not burn the chain on the first try", () => {
  const first = classifyProviderResponse({ httpStatus: 503, body: "upstream unavailable" });
  assert.equal(first.kind, "provider_down");
  assert.equal(first.switches, false);
  const third = classifyProviderResponse({ httpStatus: 503, body: "upstream unavailable", repeatCount: 2 });
  assert.equal(third.switches, true);
});

test("a 200 this probe cannot read is our blindness, not the key's failure", () => {
  // The probe used to cut every body at 2,000 characters and then parse it, so every
  // provider with a model list longer than that looked dead. A key that answers 200 has
  // answered: the verdict must never move a pointer or cool it down.
  const verdict = classifyProbeAnswer({ httpStatus: 200, body: JSON.stringify({ ok: true }) });
  assert.equal(verdict.kind, "unreadable");
  assert.equal(verdict.switches, false);
  assert.equal(verdict.cooldownSeconds, 0);
  const notJson = classifyProbeAnswer({ httpStatus: 200, body: "<html>gateway</html>" });
  assert.equal(notJson.kind, "unreadable");
  assert.equal(notJson.switches, false);
});

test("a long model list is read whole, however many characters it takes", () => {
  const many = Array.from({ length: 500 }, (_, index) => ({ id: `model-${index}` }));
  const body = JSON.stringify({ data: many });
  assert(body.length > 2000, "the case that broke it is longer than the old cut");
  const verdict = classifyProbeAnswer({ httpStatus: 200, body });
  assert.equal(verdict.kind, "ok");
  assert.equal(verdict.modelCount, 500);
});

test("an answer that is genuinely unusable is still a failure", () => {
  const verdict = classifyProviderResponse({ httpStatus: 400, body: "malformed response: cannot parse request" });
  assert.equal(verdict.switches, false, "a 4xx about the request never burns the chain");
  assert.equal(verdict.kind, "unsupported");
});

test("a disabled API on a working key is a configuration problem, not a dead key", () => {
  const verdict = classifyProviderResponse({
    httpStatus: 403,
    body: JSON.stringify({ error: { message: "Generative Language API has not been used in project 123 before or it is disabled." } }),
  });
  assert.equal(verdict.kind, "unsupported");
  assert.equal(verdict.switches, false);
});

test("model lists are read from the envelopes this repo's providers use", () => {
  assert.deepEqual(parseProviderModelList({ data: [{ id: "a" }, { id: "b" }] }), ["a", "b"]);
  assert.deepEqual(parseProviderModelList({ models: [{ name: "models/gemini-3" }] }), ["models/gemini-3"]);
  assert.deepEqual(parseProviderModelList(["x", "y"]), ["x", "y"]);
  assert.equal(parseProviderModelList({ data: [] }), null);
  assert.equal(parseProviderModelList({ error: "nope" }), null);
});

test("a key only serves the models assigned to it", () => {
  const scoped = key({ models: ["gpt-5", "o3"] });
  assert.equal(coversModel(scoped, "gpt-5"), true);
  assert.equal(coversModel(scoped, "GPT-5"), true);
  assert.equal(coversModel(scoped, "gemini-3-pro"), false);
  assert.equal(coversModel(key({ models: [] }), "anything"), true);
});

test("the chain is ordered by priority, then age, then id", () => {
  const chain = orderKeyChain(
    [
      key({ id: "b", priority: 200, created_at: "2026-11-01T00:00:00Z" }),
      key({ id: "a", priority: 200, created_at: "2026-12-01T00:00:00Z" }),
      key({ id: "c", priority: 10, created_at: "2026-12-05T00:00:00Z" }),
    ],
    "gpt-5",
    now,
  );
  assert.deepEqual(chain.map((entry) => entry.id), ["c", "b", "a"]);
});

test("a key in cooldown is skipped until its window closes", () => {
  const cooling = key({ id: "dead", priority: 1, status: "quota_exhausted", cooldown_until: "2026-12-09T23:00:00Z" });
  const live = key({ id: "live", priority: 9 });
  const chain = orderKeyChain([cooling, live], "gpt-5", now);
  assert.deepEqual(chain.map((entry) => entry.id), ["live"]);
  const later = orderKeyChain([cooling, live], "gpt-5", Date.parse("2026-12-10T00:00:00Z"));
  assert.equal(later[0].id, "dead");
});

test("the live pointer is kept while it is healthy", () => {
  const keys = [key({ id: "first", priority: 1 }), key({ id: "second", priority: 2 })];
  const kept = selectKeyForModel(keys, "gpt-5", "second", now);
  assert.equal(kept.key.id, "second");
  assert.equal(kept.reason, "kept");
});

test("failover moves to the next key, and never back to the failed one", () => {
  const keys = [key({ id: "a", priority: 1 }), key({ id: "b", priority: 2 }), key({ id: "c", priority: 3 })];
  const next = nextKeyAfter(keys, "gpt-5", "a", now);
  assert.equal(next.id, "b");
  const afterB = nextKeyAfter(keys, "gpt-5", "b", now);
  assert.equal(afterB.id, "a");
  const deadA = keys.map((entry) => (entry.id === "a" ? { ...entry, status: "quota_exhausted", cooldown_until: "2026-12-10T04:00:00Z" } : entry));
  assert.equal(nextKeyAfter(deadA, "gpt-5", "b", now).id, "c");
});

test("the switch respects the model mapping", () => {
  const keys = [
    key({ id: "openai-a", priority: 1, models: ["gpt-5"] }),
    key({ id: "openai-b", priority: 2, models: ["gpt-5", "o3"] }),
    key({ id: "openai-c", priority: 3, models: ["o3"] }),
  ];
  assert.equal(nextKeyAfter(keys, "gpt-5", "openai-a", now).id, "openai-b");
  assert.equal(nextKeyAfter(keys, "o3", "openai-b", now).id, "openai-c");
  assert.equal(nextKeyAfter(keys, "gpt-5", "openai-b", now).id, "openai-a");
});

test("an exhausted chain reports exhaustion instead of a key", () => {
  const keys = [key({ id: "only", status: "quota_exhausted", cooldown_until: "2026-12-10T04:00:00Z" })];
  const selection = selectKeyForModel(keys, "gpt-5", "only", now);
  assert.equal(selection.key, null);
  assert.equal(selection.reason, "chain_exhausted");
});

test("the router's own attempt error is classified without keeping the body", () => {
  const failure = classifyProviderCallError(
    'provider_http_429: {"error":{"type":"insufficient_quota","message":"You exceeded your current quota, key sk-live-abcdef1234567890"}}',
  );
  assert.equal(failure.kind, "quota_exhausted");
  assert.equal(failure.switches, true);
  assert.ok(!failure.detail.includes("sk-live-abcdef1234567890"));
  assert.equal(classifyProviderCallError("provider timed out after 30000ms").kind, "network");
  assert.equal(classifyProviderCallError("provider returned no text"), null);
  assert.equal(classifyProviderCallError("provider_http_400: invalid_agent_decision"), null);
});

test("keys never survive redaction", () => {
  const secret = "sk-proj-9f8a7b6c5d4e3f2a1b0c";
  const text = `Bearer ${secret} failed; key=AIzaSyD-1234567890abcdefg; {"api_key":"${secret}"}`;
  const redacted = redactSecrets(text, [secret]);
  assert.ok(!redacted.includes(secret));
  assert.ok(!redacted.includes("AIzaSyD-1234567890abcdefg"));
  assert.ok(redacted.includes("[redacted]"));
});

test("the probe is the same cheap call for every key of a provider", () => {
  const openai = probeRequestFor("openai", "https://api.openai.com/v1", "sk-test-1234");
  assert.equal(openai.method, "GET");
  assert.equal(openai.url, "https://api.openai.com/v1/models");
  assert.equal(openai.headers.Authorization, "Bearer sk-test-1234");

  const anthropic = probeRequestFor("anthropic", "https://api.anthropic.com/v1", "sk-ant-1234");
  assert.equal(anthropic.url, "https://api.anthropic.com/v1/models");
  assert.equal(anthropic.headers["x-api-key"], "sk-ant-1234");

  const google = probeRequestFor("google_ai", "https://generativelanguage.googleapis.com/v1beta", "AIza1234");
  assert.equal(google.url, "https://generativelanguage.googleapis.com/v1beta/models?key=AIza1234");

  const stored = probeRequestFor("groq", "https://api.groq.com/openai/v1/chat/completions", "gsk_1234");
  assert.equal(stored.url, "https://api.groq.com/openai/v1/models");
});

test("the probe refuses a non-https or internal endpoint", () => {
  assert.equal(probeRequestFor("openai", "http://api.openai.com/v1", "sk-1"), null);
  assert.equal(probeRequestFor("openai", "https://127.0.0.1/v1", "sk-1"), null);
  assert.equal(probeRequestFor("openai", "https://metadata.internal/v1", "sk-1"), null);
  assert.equal(probeRequestFor("openai", "not a url", "sk-1"), null);
});

test("the turn hop ceiling stays small enough to fail fast", () => {
  assert.ok(MAX_KEY_HOPS_PER_ATTEMPT >= 1 && MAX_KEY_HOPS_PER_ATTEMPT <= 5);
});

test("the state line names the live models and carries no secret", () => {
  const line = describeKeyState({ label: "جيميل ١", status: "active", liveForModels: ["gpt-5"], lastProbeStatus: "ok" });
  assert.ok(line.includes("جيميل ١"));
  assert.ok(line.includes("gpt-5"));
});

test("a turn walks the chain key by key, and stops when it runs out", () => {
  // The registry: A serves both models, B and C only model-two.
  const registry = [
    key({ id: "A", priority: 10, models: ["model-one", "model-two"] }),
    key({ id: "B", priority: 20, models: ["model-two"] }),
    key({ id: "C", priority: 30, models: ["model-two"] }),
  ];
  const used = [];

  // Each hop: pick the live key, the provider answers with this failure, the
  // policy decides whether the pointer moves.
  let live = selectKeyForModel(registry, "model-two", null, now).key;
  const answers = [
    { httpStatus: 429, body: '{"error":{"type":"insufficient_quota"}}' },
    { httpStatus: 401, body: '{"error":{"code":"invalid_api_key"}}' },
    { httpStatus: 429, body: '{"error":{"type":"insufficient_quota"}}' },
  ];

  let chain = registry;
  for (const answer of answers) {
    used.push(live.id);
    const verdict = classifyProviderResponse(answer);
    if (!verdict.switches) break;
    // The failed key is out for its cooldown, and stays out for the rest of the turn.
    chain = chain.map((entry) =>
      entry.id === live.id
        ? { ...entry, status: "quota_exhausted", cooldown_until: "2026-12-10T04:00:00Z" }
        : entry,
    );
    const next = nextKeyAfter(chain, "model-two", live.id, now);
    if (!next) {
      live = null;
      break;
    }
    live = next;
  }

  assert.deepEqual(used, ["A", "B", "C"]);
  assert.equal(live, null, "the chain ran out and nothing was handed back");
  // No key was ever tried twice in the same walk.
  assert.equal(new Set(used).size, used.length);
});

test("a model never fails over onto a key that is not assigned to it", () => {
  const registry = [
    key({ id: "A", priority: 10, models: ["model-one"] }),
    key({ id: "B", priority: 20, models: ["model-two"] }),
  ];
  const dead = registry.map((entry) => (entry.id === "A" ? { ...entry, status: "auth_failed", cooldown_until: "2026-12-10T20:00:00Z" } : entry));
  assert.equal(nextKeyAfter(dead, "model-one", "A", now), null);
  assert.equal(nextKeyAfter(dead, "model-two", "A", now).id, "B");
});

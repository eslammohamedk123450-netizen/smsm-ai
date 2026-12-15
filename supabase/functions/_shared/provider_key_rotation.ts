// supabase/functions/_shared/provider_key_rotation.ts
//
// The policy behind provider key rotation, with no network, no database and no
// Deno APIs in it. Every decision the router and the prober make about a key is
// one of these functions, so the same inputs always pick the same key.
//
// Rules encoded here:
//   * One key serves a model at a time, and only a key assigned to that model is
//     eligible for it.
//   * Quota exhaustion, an auth failure, a rate limit or a malformed answer moves
//     the pointer at once. A provider outage or a network error does not, until it
//     repeats: one bad minute at a provider must not burn the whole chain.
//   * A failing key is cooled down, so nothing calls it again in the same turn.
//   * Nothing here returns a key or a raw provider body. Details are redacted and
//     truncated before they can reach a log, an event row or a reply.

export type KeyFailureKind =
  | "ok"
  | "quota_exhausted"
  | "auth_failed"
  | "rate_limited"
  | "malformed"
  /** HTTP 200 with a body we could not read: our bug, not the key's. */
  | "unreadable"
  | "provider_down"
  | "network"
  | "unsupported";

export interface KeyFailurePolicy {
  /** Move to the next key as soon as this failure is seen. */
  switches: boolean;
  /** How long the failed key is skipped before it may be tried again. */
  cooldownSeconds: number;
  /** Consecutive failures of this kind needed before the pointer moves. */
  repeatsBeforeSwitch: number;
}

/**
 * Cooldowns are the recovery cadence as well as the skip window: the prober runs
 * every 30 minutes, so a six-hour cooldown means a quota-exhausted key is checked
 * again about twelve times before the day is out and comes back on its own once
 * the quota resets.
 */
export const KEY_FAILURE_POLICY: Record<KeyFailureKind, KeyFailurePolicy> = {
  ok: { switches: false, cooldownSeconds: 0, repeatsBeforeSwitch: Number.POSITIVE_INFINITY },
  quota_exhausted: { switches: true, cooldownSeconds: 6 * 60 * 60, repeatsBeforeSwitch: 1 },
  auth_failed: { switches: true, cooldownSeconds: 24 * 60 * 60, repeatsBeforeSwitch: 1 },
  rate_limited: { switches: true, cooldownSeconds: 10 * 60, repeatsBeforeSwitch: 1 },
  malformed: { switches: true, cooldownSeconds: 30 * 60, repeatsBeforeSwitch: 1 },
  // A 200 we cannot parse is a defect in this probe. It never moves a pointer, never
  // cools a key down and never marks one unhealthy: the key answered.
  unreadable: { switches: false, cooldownSeconds: 0, repeatsBeforeSwitch: Number.POSITIVE_INFINITY },
  provider_down: { switches: true, cooldownSeconds: 5 * 60, repeatsBeforeSwitch: 3 },
  network: { switches: true, cooldownSeconds: 5 * 60, repeatsBeforeSwitch: 3 },
  unsupported: { switches: false, cooldownSeconds: 0, repeatsBeforeSwitch: Number.POSITIVE_INFINITY },
};

/** The key status a failure kind leaves behind. `ok` restores `active`. */
export const KEY_STATUS_FOR_KIND: Record<KeyFailureKind, string> = {
  ok: "active",
  quota_exhausted: "quota_exhausted",
  auth_failed: "auth_failed",
  rate_limited: "rate_limited",
  malformed: "unhealthy",
  unreadable: "active",
  provider_down: "unhealthy",
  network: "unhealthy",
  unsupported: "active",
};

/** A single turn may try this many keys for one model before it gives up. */
export const MAX_KEY_HOPS_PER_ATTEMPT = 3;

export interface ClassifiedFailure {
  kind: KeyFailureKind;
  /** Stable machine code, safe to store and to show. */
  code: string;
  /** Redacted, truncated human detail. Never a key, never a whole body. */
  detail: string;
  httpStatus: number | null;
  /** True when this failure should move the pointer now (policy + repeat count). */
  switches: boolean;
  cooldownSeconds: number;
}

const QUOTA_MARKERS = [
  "insufficient_quota",
  "exceeded your current quota",
  "quota exceeded",
  "quota_exceeded",
  "you exceeded your current quota",
  "billing_hard_limit_reached",
  "billing not active",
  "credit balance is too low",
  "insufficient credit",
  "insufficient_credits",
  "no credits",
  "out of credits",
  "payment required",
  "free tier",
  "resource_exhausted",
  "daily limit",
  "monthly limit",
  "exceeded the limit",
];

const RATE_MARKERS = [
  "rate limit",
  "rate_limit",
  "too many requests",
  "requests per minute",
  "tokens per minute",
  "slow down",
  "overloaded",
  "capacity",
];

const AUTH_MARKERS = [
  "invalid_api_key",
  "invalid api key",
  "incorrect api key",
  "api key not valid",
  "api_key_invalid",
  "invalid key",
  "unauthorized",
  "authentication",
  "unauthenticated",
  "invalid bearer",
  "token has expired",
  "api key expired",
];

const CONFIG_MARKERS = [
  "has not been used",
  "it is disabled",
  "api_disabled",
  "service_disabled",
  "not been used in project",
  "enable it by visiting",
  "not enabled",
  "api is not enabled",
  "permission_denied",
  "permission denied",
  "does not have access",
  "unsupported model",
  "model not found",
  "invalid model",
  "unknown model",
];

const MALFORMED_MARKERS = [
  "unexpected response format",
  "invalid json",
  "could not parse",
  "malformed",
];

function includesAny(haystack: string, needles: string[]): boolean {
  return needles.some((needle) => haystack.includes(needle));
}

/** Key-shaped strings a provider might echo back inside an error body. */
const SECRET_PATTERNS: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{8,}/g,
  /\bsk-proj-[A-Za-z0-9_-]{8,}/g,
  /\bAIza[0-9A-Za-z_-]{10,}/g,
  /\bgsk_[A-Za-z0-9_-]{8,}/g,
  /\bxai-[A-Za-z0-9_-]{8,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/gi,
  /([?&](?:key|api_key|apikey|access_token)=)[^&\s"']+/gi,
  /("(?:api_key|apiKey|authorization|Authorization)"\s*:\s*")[^"]+"/g,
];

/**
 * Removes anything key-shaped from text that is about to be stored or shown.
 * Known secrets are replaced first, then the patterns above catch the rest.
 */
export function redactSecrets(text: unknown, knownSecrets: string[] = []): string {
  let value = typeof text === "string" ? text : text == null ? "" : String(text);
  for (const secret of knownSecrets) {
    if (typeof secret === "string" && secret.length >= 8) value = value.split(secret).join("[redacted]");
  }
  for (const pattern of SECRET_PATTERNS) {
    value = value.replace(pattern, (_match, prefix?: string) => (prefix ? `${prefix}[redacted]` : "[redacted]"));
  }
  value = value.replace(/\s+/g, " ").trim();
  return value.slice(0, 240);
}

/**
 * Classifies one provider answer. `httpStatus` is null when the call never got a
 * response (DNS, TLS, timeout). `repeatCount` is how many times this kind has
 * already happened in a row for the key, which decides the slow-switch kinds.
 */
export function classifyProviderResponse(input: {
  httpStatus: number | null;
  body?: string | null;
  timedOut?: boolean;
  repeatCount?: number;
  knownSecrets?: string[];
}): ClassifiedFailure {
  const status = input.httpStatus;
  const body = redactSecrets(input.body ?? "", input.knownSecrets ?? []).toLowerCase();
  const repeatCount = Math.max(0, Math.floor(input.repeatCount ?? 0));

  const decide = (kind: KeyFailureKind, code: string, detail: string): ClassifiedFailure => {
    const policy = KEY_FAILURE_POLICY[kind];
    const switches = policy.switches && repeatCount + 1 >= policy.repeatsBeforeSwitch;
    return {
      kind,
      code,
      detail: redactSecrets(detail, input.knownSecrets ?? []),
      httpStatus: status,
      switches,
      cooldownSeconds: switches ? policy.cooldownSeconds : 0,
    };
  };

  if (status === null) {
    if (input.timedOut) return decide("network", "probe_timeout", "The provider did not answer in time.");
    return decide("network", "provider_unreachable", body || "The provider could not be reached.");
  }

  // Body markers outrank the status code: OpenAI answers 429 with
  // `insufficient_quota` for an exhausted account, which is not a rate limit.
  if (includesAny(body, QUOTA_MARKERS)) {
    return decide("quota_exhausted", "quota_exhausted", body || "The provider reports the quota is exhausted.");
  }
  if (status === 402) {
    return decide("quota_exhausted", "payment_required", body || "The provider requires payment.");
  }
  if (status === 401 || status === 403) {
    if (includesAny(body, CONFIG_MARKERS)) {
      return decide("unsupported", "provider_config_denied", body || "The provider denied this call for a configuration reason.");
    }
    if (includesAny(body, AUTH_MARKERS) || status === 401) {
      return decide("auth_failed", "auth_failed", body || "The provider rejected the key.");
    }
    return decide("auth_failed", "auth_forbidden", body || "The provider refused the key.");
  }
  if (status === 429) {
    if (includesAny(body, RATE_MARKERS)) {
      return decide("rate_limited", "rate_limited", body || "The provider is rate limiting.");
    }
    return decide("rate_limited", "rate_limited", body || "The provider is rate limiting.");
  }
  // Groq answers 413 when a request would exceed the key's tokens-per-minute
  // ceiling. That is the key's allowance for the minute, not the model's fault
  // and not a defect in our request: another key for the same model can serve
  // the turn, so the failure moves the chain instead of being charged to the
  // model. A 413 with no rate marker is a genuinely oversized request and still
  // moves nothing.
  if (status === 413 && includesAny(body, RATE_MARKERS)) {
    return decide("rate_limited", "rate_limited_tpm", body || "The request would exceed this key's tokens-per-minute ceiling.");
  }
  if (status === 404 || status === 405 || status === 501) {
    return decide("unsupported", "probe_endpoint_unsupported", body || "This provider has no cheap list endpoint.");
  }
  if (status >= 500) {
    return decide("provider_down", "provider_http_5xx", body || `The provider answered ${status}.`);
  }
  if (status >= 400) {
    // A remaining 4xx is about the request, not the key: switching keys would
    // spend the whole chain on a bug of ours. It is recorded and nothing moves.
    if (includesAny(body, AUTH_MARKERS)) {
      return decide("auth_failed", "auth_failed", body || "The provider rejected the key.");
    }
    if (includesAny(body, CONFIG_MARKERS)) {
      return decide("unsupported", "provider_config_denied", body || "The provider denied this call for a configuration reason.");
    }
    if (includesAny(body, MALFORMED_MARKERS)) {
      return decide("unsupported", "malformed_response", body || "The provider answered something unusable.");
    }
    return decide("unsupported", `provider_http_${status}`, body || `The provider answered ${status}.`);
  }
  return { kind: "ok", code: "ok", detail: "", httpStatus: status, switches: false, cooldownSeconds: 0 };
}

/**
 * Reads a provider's model list out of whichever envelope it uses. A non-null
 * result is the proof a key works: the call is cheap, identical for every key of
 * that provider, and needs no tokens.
 */
export function parseProviderModelList(payload: unknown): string[] | null {
  const listFrom = (value: unknown): string[] | null => {
    if (!Array.isArray(value)) return null;
    const ids: string[] = [];
    for (const item of value) {
      if (typeof item === "string") {
        ids.push(item);
        continue;
      }
      if (item && typeof item === "object") {
        const record = item as Record<string, unknown>;
        const id = record.id ?? record.name ?? record.model ?? record.slug;
        if (typeof id === "string" && id.trim()) ids.push(id.trim());
      }
    }
    return ids.length > 0 ? ids : null;
  };

  if (Array.isArray(payload)) return listFrom(payload);
  if (!payload || typeof payload !== "object") return null;
  const root = payload as Record<string, unknown>;
  for (const key of ["data", "models", "result", "items"]) {
    const ids = listFrom(root[key]);
    if (ids) return ids;
  }
  return null;
}

/** Turns a probe answer into a verdict, without ever keeping the body. */
export function classifyProbeAnswer(input: {
  httpStatus: number | null;
  body?: string | null;
  timedOut?: boolean;
  repeatCount?: number;
  knownSecrets?: string[];
}): ClassifiedFailure & { modelCount: number } {
  const base = classifyProviderResponse(input);
  if (base.kind !== "ok") return { ...base, modelCount: 0 };
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(input.body ?? "");
  } catch {
    return {
      kind: "unreadable",
      code: "probe_body_not_json",
      detail: redactSecrets(`HTTP ${input.httpStatus} with a body this probe could not parse (${(input.body ?? "").length} bytes): ${(input.body ?? "").slice(0, 160)}`, input.knownSecrets ?? []),
      httpStatus: input.httpStatus,
      switches: false,
      cooldownSeconds: 0,
      modelCount: 0,
    };
  }
  const models = parseProviderModelList(parsed);
  if (!models) {
    return {
      kind: "unreadable",
      code: "probe_body_without_models",
      detail: redactSecrets(`HTTP ${input.httpStatus} answered JSON with no model list: ${JSON.stringify(parsed).slice(0, 160)}`, input.knownSecrets ?? []),
      httpStatus: input.httpStatus,
      switches: false,
      cooldownSeconds: 0,
      modelCount: 0,
    };
  }
  return { ...base, modelCount: models.length };
}

export interface ProviderKeyRecord {
  id: string;
  provider_id: number;
  label?: string | null;
  /** Model identifiers this key may serve. Empty means every model of the provider. */
  models: string[];
  priority: number;
  status: string;
  cooldown_until?: string | null;
  consecutive_failures?: number;
  created_at?: string | null;
}

/** True when the key is allowed to serve this model. */
export function coversModel(key: ProviderKeyRecord, modelIdentifier: string): boolean {
  if (!Array.isArray(key.models) || key.models.length === 0) return true;
  const wanted = modelIdentifier.trim().toLowerCase();
  return key.models.some((model) => model.trim().toLowerCase() === wanted);
}

/**
 * True when the key may serve traffic right now. `disabled` is the only status
 * that keeps a key out for good; every other status is a reason plus a cooldown,
 * and the key returns to the chain by itself when the window closes. A key that
 * is still broken fails again, is cooled down again, and the pointer moves on, so
 * a revoked key costs one attempt per window instead of one per request.
 */
export function isSelectable(key: ProviderKeyRecord, now: number = Date.now()): boolean {
  if (key.status === "disabled") return false;
  if (!key.cooldown_until) return true;
  const until = Date.parse(key.cooldown_until);
  return Number.isNaN(until) ? true : until <= now;
}

/**
 * The ordered chain for one model: eligible keys by priority, then age, then id.
 * This is the whole determinism guarantee: same registry, same order.
 */
export function orderKeyChain(
  keys: ProviderKeyRecord[],
  modelIdentifier: string,
  now: number = Date.now(),
): ProviderKeyRecord[] {
  return keys
    .filter((key) => coversModel(key, modelIdentifier) && isSelectable(key, now))
    .slice()
    .sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      const aCreated = a.created_at ? Date.parse(a.created_at) : 0;
      const bCreated = b.created_at ? Date.parse(b.created_at) : 0;
      if (aCreated !== bCreated) return aCreated - bCreated;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
}

/**
 * The key that should serve this model now: the recorded pointer when it is still
 * eligible, otherwise the head of the chain. Recovery never yanks the pointer
 * back, so a key that comes back from a quota reset waits its turn instead of
 * flapping every probe.
 */
export function selectKeyForModel(
  keys: ProviderKeyRecord[],
  modelIdentifier: string,
  currentKeyId: string | null,
  now: number = Date.now(),
): { key: ProviderKeyRecord | null; reason: "kept" | "initial" | "recovered" | "chain_exhausted" } {
  const chain = orderKeyChain(keys, modelIdentifier, now);
  if (currentKeyId) {
    const kept = chain.find((key) => key.id === currentKeyId);
    if (kept) return { key: kept, reason: "kept" };
  }
  if (chain.length === 0) return { key: null, reason: "chain_exhausted" };
  return { key: chain[0], reason: currentKeyId ? "recovered" : "initial" };
}

/** The next key after the one that just failed. Never the failed key itself. */
export function nextKeyAfter(
  keys: ProviderKeyRecord[],
  modelIdentifier: string,
  failedKeyId: string,
  now: number = Date.now(),
): ProviderKeyRecord | null {
  const chain = orderKeyChain(keys, modelIdentifier, now).filter((key) => key.id !== failedKeyId);
  return chain.length > 0 ? chain[0] : null;
}

/**
 * Codes the router's own parsers produce. The model answered; the answer did not
 * fit our protocol. They must never cost a key.
 */
const NON_KEY_ERROR_CODES = [
  "invalid_agent_decision",
  "invalid_agent_decision_after_repair",
  "invalid_agent_summary",
  "invalid_reviewer_verdict",
  "invalid_task_dag",
  "generic_connector_refusal",
  "empty_response",
  "provider returned no text",
  "client_cancelled",
  "race_lost",
];

/**
 * Pulls a key-level failure out of the router's own attempt error string, which
 * `openCandidate` builds as `provider_http_<status>: <body>`.
 */
export function classifyProviderCallError(
  errorText: string,
  repeatCount = 0,
  knownSecrets: string[] = [],
): ClassifiedFailure | null {
  const text = typeof errorText === "string" ? errorText : String(errorText ?? "");
  if (NON_KEY_ERROR_CODES.some((code) => text.includes(code))) return null;
  const httpMatch = text.match(/provider_http_(\d{3})\s*:?\s*([\s\S]*)$/);
  if (httpMatch) {
    return classifyProviderResponse({
      httpStatus: Number(httpMatch[1]),
      body: httpMatch[2] ?? "",
      repeatCount,
      knownSecrets,
    });
  }
  if (/provider timed out/i.test(text)) {
    return classifyProviderResponse({ httpStatus: null, timedOut: true, repeatCount, knownSecrets });
  }
  if (/no text|empty/i.test(text)) return null;
  if (/network|fetch failed|dns|connection|socket|econn|tls/i.test(text)) {
    return classifyProviderResponse({ httpStatus: null, body: text, repeatCount, knownSecrets });
  }
  return null;
}

/**
 * The cheap call used to probe a key: the provider's model list. It costs no
 * tokens, it answers for the key alone, and it is the same request for every key
 * of a provider, which is what makes the probe comparable across keys.
 */
export function probeRequestFor(
  providerType: string,
  baseUrl: string,
  apiKey: string,
): { url: string; method: "GET"; headers: Record<string, string> } | null {
  if (typeof baseUrl !== "string" || typeof apiKey !== "string" || !apiKey) return null;
  let url: URL;
  try {
    url = new URL(baseUrl.trim());
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (url.protocol !== "https:" || url.username || url.password || url.hash || !host) return null;
  if (host === "localhost" || host === "metadata" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return null;
  if (/^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) return null;

  const kind = (providerType ?? "").trim().toLowerCase();
  // Some rows store the full chat endpoint; the probe wants the base.
  let path = url.pathname.replace(/\/+$/, "").replace(/\/chat\/completions$/i, "");
  const origin = url.origin;

  if (kind === "google_ai" || kind === "gemini" || kind === "google") {
    const googleBase = path.replace(/\/openai$/i, "") || "/v1beta";
    return {
      url: `${origin}${googleBase}/models?key=${encodeURIComponent(apiKey)}`,
      method: "GET",
      headers: { Accept: "application/json" },
    };
  }
  if (kind === "anthropic") {
    const anthropicBase = path || "/v1";
    return {
      url: `${origin}${anthropicBase}/models`,
      method: "GET",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        Accept: "application/json",
      },
    };
  }
  // Every OpenAI-compatible provider in this repo: GET {base}/models.
  return {
    url: `${origin}${path}/models`,
    method: "GET",
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
  };
}

/** A short, owner-readable line for the state screen; no key material. */
export function describeKeyState(input: {
  label: string;
  status: string;
  liveForModels: string[];
  lastProbeStatus?: string | null;
  lastProbeAt?: string | null;
}): string {
  const live = input.liveForModels.length > 0 ? `شغال على ${input.liveForModels.join(", ")}` : "مش شغال دلوقتي";
  return `${input.label}: ${live} (${input.status})`;
}

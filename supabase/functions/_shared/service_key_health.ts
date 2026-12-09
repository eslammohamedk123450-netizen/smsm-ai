/**
 * Free health probes for every service whose key lives in the user vault.
 *
 * The rule the owner repeated: test the key, spend nothing. So every probe here
 * is a request the provider answers without charging for it - a model list, a
 * voice list, a usage or account read, or an empty request that the provider
 * rejects for a missing field *after* it has checked the key. No completion, no
 * transcription, no generation, no send, ever.
 *
 * A service with no free probe is not polled. It is reported as `probe_undefined`
 * and its key sits on the "cannot be watched for free" list, which is honest and
 * costs nothing. Inventing a cheap-looking probe that actually bills would break
 * the one rule that matters here.
 *
 * Every entry below was answered by the live key in the owner's vault on
 * 2026-12-09/10 EET; the comment on each one records what came back, including
 * the rejections that mean "alive but narrow" rather than "dead".
 */

export type ProbeOutcome =
  | "ok"
  | "restricted"
  | "auth_failed"
  | "quota_exhausted"
  | "rate_limited"
  | "unreachable"
  | "probe_undefined"
  | "provider_error";

export type ProbeRequest = {
  url: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: string;
};

export type ServiceProbe = {
  service: string;
  displayName: string;
  /** The endpoint's shape, in one line, for the screen and the docs. */
  endpoint: string;
  /** Why this request is free. */
  why: string;
  /** ISO date the live key answered this endpoint. */
  verified: string;
  build: (secret: string) => ProbeRequest | null | Promise<ProbeRequest | null>;
  /** Statuses that prove the provider accepted the key. */
  alive: number[];
  /** Statuses that prove the provider rejected the key. */
  dead: number[];
  /** Bodies that prove acceptance even when the status is a 4xx. */
  aliveBody?: (body: string) => boolean;
  /** Bodies that prove rejection even when the status is ambiguous. */
  deadBody?: (body: string) => boolean;
  /** Bodies that prove the key is alive but narrower than a full-access key. */
  narrowBody?: (body: string) => boolean;
};

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36";

const json = (extra: Record<string, string> = {}): Record<string, string> => ({
  Accept: "application/json",
  "User-Agent": UA,
  ...extra,
});

const bearer = (secret: string, extra: Record<string, string> = {}) =>
  json({ Authorization: `Bearer ${secret}`, ...extra });

/** Parse a JSON credential stored as one value (tigris, veryfi). */
export function parseCredential(secret: string): Record<string, string> {
  try {
    const parsed = JSON.parse(secret);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === "string") out[k] = v;
      }
      return out;
    }
  } catch {
    // A bare string secret is the normal case.
  }
  return {};
}

const lower = (body: string) => (body || "").toLowerCase();

const get = (url: string, headers: Record<string, string>): ProbeRequest => ({ url, method: "GET", headers });
const post = (url: string, headers: Record<string, string>, body = "{}"): ProbeRequest => ({
  url,
  method: "POST",
  headers: { ...headers, "Content-Type": "application/json" },
  body,
});


async function sha256Hex(data: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(data));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmacSha256(key: ArrayBuffer | Uint8Array, message: string): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    key as unknown as ArrayBuffer,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(message));
  return new Uint8Array(signature);
}

/**
 * Tigris is S3, so the only free call is a signed ListBuckets. Nothing is
 * stored, read or transferred: the provider just lists the bucket names.
 */
export async function buildTigrisProbe(secret: string): Promise<ProbeRequest | null> {
  const cred = parseCredential(secret);
  const accessKeyId = cred.access_key_id;
  const secretKey = cred.secret_access_key;
  if (!accessKeyId || !secretKey) return null;

  const host = "fly.storage.tigris.dev";
  const region = "us-east-1";
  const amzDate = new Date().toISOString().replace(/[:-]|\.[0-9]{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = await sha256Hex("");
  const canonicalRequest = [
    "GET",
    "/",
    "",
    `host:${host}`,
    `x-amz-content-sha256:${payloadHash}`,
    `x-amz-date:${amzDate}`,
    "",
    "host;x-amz-content-sha256;x-amz-date",
    payloadHash,
  ].join("\n");
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    await sha256Hex(canonicalRequest),
  ].join("\n");

  let signingKey = await hmacSha256(new TextEncoder().encode(`AWS4${secretKey}`), dateStamp);
  signingKey = await hmacSha256(signingKey, region);
  signingKey = await hmacSha256(signingKey, "s3");
  signingKey = await hmacSha256(signingKey, "aws4_request");
  const signature = [...(await hmacSha256(signingKey, stringToSign))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  return {
    url: `https://${host}/`,
    method: "GET",
    headers: {
      Authorization:
        `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, ` +
        `SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=${signature}`,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      "User-Agent": UA,
      Accept: "application/xml",
    },
  };
}

export const SERVICE_PROBES: Record<string, ServiceProbe> = {
  agnes: {
    service: "agnes",
    displayName: "Agnes AI",
    endpoint: "GET https://apihub.agnes-ai.com/v1/models",
    why: "model list, no tokens",
    verified: "2026-12-09",
    build: (s) => get("https://apihub.agnes-ai.com/v1/models", bearer(s)),
    alive: [200],
    dead: [401, 403],
  },
  anoman: {
    service: "anoman",
    displayName: "Anoman",
    endpoint: "GET https://api.anoman.io/v1/models",
    why: "model list, no tokens",
    verified: "2026-12-09",
    build: (s) => get("https://api.anoman.io/v1/models", bearer(s)),
    alive: [200],
    dead: [401, 403],
  },
  assemblyai: {
    service: "assemblyai",
    displayName: "AssemblyAI",
    endpoint: "GET https://api.assemblyai.com/v2/account",
    why: "account read, no transcription",
    verified: "2026-12-09",
    build: (s) => get("https://api.assemblyai.com/v2/account", json({ Authorization: s })),
    alive: [200],
    dead: [401, 403],
  },
  betterstack: {
    service: "betterstack",
    displayName: "Better Stack",
    endpoint: "GET https://uptime.betterstack.com/api/v2/monitors",
    why: "monitor list, no events written",
    verified: "2026-12-09",
    build: (s) => get("https://uptime.betterstack.com/api/v2/monitors", bearer(s)),
    alive: [200],
    dead: [401, 403],
  },
  deepgram: {
    service: "deepgram",
    displayName: "Deepgram",
    endpoint: "GET https://api.deepgram.com/v1/projects",
    why: "project list, no audio minutes",
    verified: "2026-12-09",
    build: (s) => get("https://api.deepgram.com/v1/projects", json({ Authorization: `Token ${s}` })),
    alive: [200],
    dead: [401, 403],
  },
  elevenlabs: {
    service: "elevenlabs",
    displayName: "ElevenLabs",
    endpoint: "GET https://api.elevenlabs.io/v1/user",
    why: "account read, no characters spent",
    verified: "2026-12-09",
    build: (s) => get("https://api.elevenlabs.io/v1/user", json({ "xi-api-key": s })),
    alive: [200],
    dead: [401, 403],
  },
  exa: {
    service: "exa",
    displayName: "Exa",
    endpoint: "POST https://api.exa.ai/search {} (rejected before searching)",
    why: "an empty body fails validation before any search runs or any credit is used",
    verified: "2026-12-09",
    build: (s) => post("https://api.exa.ai/search", json({ "x-api-key": s })),
    alive: [400],
    dead: [401, 403],
    aliveBody: (b) => lower(b).includes("invalid request body") || lower(b).includes("validation"),
  },
  firecrawl: {
    service: "firecrawl",
    displayName: "Firecrawl",
    endpoint: "GET https://api.firecrawl.dev/v1/team/credit-usage",
    why: "credit read, no scrape",
    verified: "2026-12-09",
    build: (s) => get("https://api.firecrawl.dev/v1/team/credit-usage", bearer(s)),
    alive: [200],
    dead: [401, 403],
  },
  gemini: {
    service: "gemini",
    displayName: "Google Gemini",
    endpoint: "GET https://generativelanguage.googleapis.com/v1beta/models",
    why: "model list, no tokens",
    verified: "2026-12-09",
    build: (s) => get(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(s)}`, json()),
    alive: [200],
    dead: [400, 401, 403],
    deadBody: (b) => lower(b).includes("api_key_invalid") || lower(b).includes("api key not valid"),
  },
  gladia: {
    service: "gladia",
    displayName: "Gladia",
    endpoint: "GET https://api.gladia.io/v2/pre-recorded?limit=1",
    why: "job list, no transcription minutes",
    verified: "2026-12-09",
    build: (s) => get("https://api.gladia.io/v2/pre-recorded?limit=1", json({ "x-gladia-key": s })),
    alive: [200],
    dead: [401, 403],
  },
  groq: {
    service: "groq",
    displayName: "Groq",
    endpoint: "GET https://api.groq.com/openai/v1/models",
    why: "model list, no tokens",
    verified: "2026-12-09",
    build: (s) => get("https://api.groq.com/openai/v1/models", bearer(s)),
    alive: [200],
    dead: [401, 403],
  },
  imagekit: {
    service: "imagekit",
    displayName: "ImageKit",
    endpoint: "GET https://api.imagekit.io/v1/files?limit=1",
    why: "file list, no transformation units",
    verified: "2026-12-09",
    build: (s) => {
      const basic = btoa(`${s}:`);
      return get("https://api.imagekit.io/v1/files?limit=1", json({ Authorization: `Basic ${basic}` }));
    },
    alive: [200],
    dead: [401, 403],
  },
  openrouter: {
    service: "openrouter",
    displayName: "OpenRouter",
    endpoint: "GET https://openrouter.ai/api/v1/key",
    why: "key metadata read, no tokens",
    verified: "2026-12-09",
    build: (s) => get("https://openrouter.ai/api/v1/key", bearer(s)),
    alive: [200],
    dead: [401, 403],
  },
  packetai: {
    service: "packetai",
    displayName: "PacketAI",
    endpoint: "GET https://api.packet.ai/v1/models",
    why: "model list, no inference",
    verified: "2026-12-09",
    build: (s) => get("https://api.packet.ai/v1/models", bearer(s)),
    alive: [200],
    dead: [401, 403],
  },
  pinecone: {
    service: "pinecone",
    displayName: "Pinecone",
    endpoint: "GET https://api.pinecone.io/indexes",
    why: "control-plane index list, no vector operations",
    verified: "2026-12-09",
    build: (s) => get("https://api.pinecone.io/indexes", json({ "Api-Key": s, "X-Pinecone-API-Version": "2024-07" })),
    alive: [200],
    dead: [401, 403],
  },
  pixabay: {
    service: "pixabay",
    displayName: "Pixabay",
    endpoint: "GET https://pixabay.com/api/?q=test&per_page=3",
    why: "search read on a free API",
    verified: "2026-12-09",
    build: (s) => get(`https://pixabay.com/api/?key=${encodeURIComponent(s)}&q=test&per_page=3`, json()),
    alive: [200],
    dead: [400, 401, 403],
    deadBody: (b) => lower(b).includes("invalid or missing api key"),
  },
  resend: {
    service: "resend",
    displayName: "Resend",
    endpoint: "POST https://api.resend.com/emails {} (rejected for a missing field)",
    why: "an empty send fails validation before any mail is created; a send-only key still passes auth",
    verified: "2026-12-09",
    build: (s) => post("https://api.resend.com/emails", bearer(s)),
    alive: [422],
    dead: [401, 403],
    aliveBody: (b) => lower(b).includes("missing `to`") || lower(b).includes("missing to"),
    narrowBody: (b) => lower(b).includes("restricted to only send emails"),
  },
  rime: {
    service: "rime",
    displayName: "Rime",
    endpoint: "GET https://users.rime.ai/v1/voices (rejected for a missing body)",
    why: "the provider answers 400 \"request body is required\" only after it accepts the key; a bad key gets 401 and no audio is generated either way",
    verified: "2026-12-09",
    build: (s) => get("https://users.rime.ai/v1/voices", bearer(s)),
    alive: [400],
    dead: [401, 403],
    aliveBody: (b) => lower(b).includes("request body is required"),
  },
  serper: {
    service: "serper",
    displayName: "Serper",
    endpoint: "POST https://google.serper.dev/search {} (rejected for a missing query)",
    why: "no query means no search runs, so no credits are spent; auth is still checked",
    verified: "2026-12-09",
    build: (s) => post("https://google.serper.dev/search", json({ "X-API-KEY": s })),
    alive: [400],
    dead: [401, 403],
    aliveBody: (b) => lower(b).includes("missing query parameter"),
  },
  speechify: {
    service: "speechify",
    displayName: "Speechify",
    endpoint: "GET https://api.sws.speechify.com/v1/voices",
    why: "voice list, no audio generated",
    verified: "2026-12-09",
    build: (s) => get("https://api.sws.speechify.com/v1/voices", bearer(s)),
    alive: [200],
    dead: [401, 403],
  },
  speechmatics: {
    service: "speechmatics",
    displayName: "Speechmatics",
    endpoint: "GET https://asr.api.speechmatics.com/v2/jobs",
    why: "job list, no audio minutes",
    verified: "2026-12-09",
    build: (s) => get("https://asr.api.speechmatics.com/v2/jobs", bearer(s)),
    alive: [200],
    dead: [401],
    narrowBody: (b) => lower(b).includes("forbidden operation"),
  },
  supadata: {
    service: "supadata",
    displayName: "Supadata",
    endpoint: "GET https://api.supadata.ai/v1/health",
    why: "health read that still requires the key (401 without it)",
    verified: "2026-12-09",
    build: (s) => get("https://api.supadata.ai/v1/health", json({ "x-api-key": s })),
    alive: [200],
    dead: [401, 403],
  },
  tavily: {
    service: "tavily",
    displayName: "Tavily",
    endpoint: "GET https://api.tavily.com/usage",
    why: "usage read, no search credits",
    verified: "2026-12-09",
    build: (s) => get("https://api.tavily.com/usage", bearer(s)),
    alive: [200],
    dead: [401, 403],
  },
  tigris: {
    service: "tigris",
    displayName: "Tigris",
    endpoint: "GET https://fly.storage.tigris.dev/ (signed S3 ListBuckets)",
    why: "listing bucket names is a free control call; nothing is stored, read or transferred",
    verified: "2026-12-09",
    build: (s) => buildTigrisProbe(s),
    alive: [200],
    dead: [401, 403],
    deadBody: (b) => lower(b).includes("signaturedoesnotmatch") || lower(b).includes("invalidaccesskeyid"),
  },
  uptimerobot: {
    service: "uptimerobot",
    displayName: "UptimeRobot",
    endpoint: "POST https://api.uptimerobot.com/v2/getAccountDetails",
    why: "account read, no monitor calls",
    verified: "2026-12-09",
    build: (s) => ({
      url: "https://api.uptimerobot.com/v2/getAccountDetails",
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": UA, Accept: "application/json" },
      body: `api_key=${encodeURIComponent(s)}&format=json`,
    }),
    alive: [200],
    dead: [401, 403],
    deadBody: (b) => lower(b).includes('"stat":"fail"'),
  },
  veryfi: {
    service: "veryfi",
    displayName: "Veryfi",
    endpoint: "GET https://api.veryfi.com/api/v8/partner/documents/ (rejected for malformed params)",
    why: "a rejected query still proves the three-part credential; no document is processed",
    verified: "2026-12-09",
    build: (s) => {
      const cred = parseCredential(s);
      return get("https://api.veryfi.com/api/v8/partner/documents/?limit=1", json({
        "CLIENT-ID": cred.client_id ?? "",
        AUTHORIZATION: `apikey ${cred.username ?? ""}:${cred.api_key ?? ""}`,
      }));
    },
    alive: [200, 400],
    dead: [401, 403],
    aliveBody: (b) => lower(b).includes("malformed parameters") || lower(b).includes('"documents"'),
  },
  voyage: {
    service: "voyage",
    displayName: "Voyage AI",
    endpoint: "POST https://api.voyageai.com/v1/embeddings {} (rejected before embedding)",
    why: "an empty body is rejected before any text is embedded, so no tokens are billed",
    verified: "2026-12-09",
    build: (s) => post("https://api.voyageai.com/v1/embeddings", bearer(s)),
    alive: [400],
    dead: [401, 403],
    aliveBody: (b) => lower(b).includes("request body is not valid json") || lower(b).includes("arguments were not specified"),
  },
};

/** Services with no free probe. Listed so the screen can say why, not guess. */
export const UNWATCHABLE_SERVICES: Record<string, string> = {
  openverse: "Openverse needs no key at all, so there is nothing to check: the stored value is never used by the provider.",
  qa_e2e_key: "A test key with no provider behind it.",
};

const SLOT_SERVICES = [...Object.keys(SERVICE_PROBES), ...Object.keys(UNWATCHABLE_SERVICES)].sort(
  (a, b) => b.length - a.length,
);

/**
 * Which service a vault slot belongs to. Slots are named after the service and
 * may carry an account suffix (`resend-solina`, `serper-pkpl8116`), so the
 * longest known prefix wins.
 */
export function serviceForSlot(slotKey: string): string {
  const key = (slotKey || "").toLowerCase();
  for (const service of SLOT_SERVICES) {
    if (key === service || key.startsWith(`${service}-`)) return service;
  }
  return key.split("-")[0] || "unknown";
}

/** Cloudflare answered instead of the provider: not the key's fault. */
export function looksLikeEdgeBlock(status: number | null, body: string): boolean {
  if (status === 429) return false;
  const b = lower(body);
  return (
    b.includes("developers.cloudflare.com/support/troubleshooting/http-status-codes") ||
    b.includes("error code: 1010") ||
    b.includes("error code: 1020") ||
    b.includes("<html")
  );
}

export type Classification = {
  outcome: ProbeOutcome;
  note: string;
};

/**
 * Read the provider's answer. Only an answer that names the key decides the
 * key's fate; a blocked or unreachable request leaves the verdict where it was.
 */
export function classifyProbe(service: string, status: number | null, body: string): Classification {
  const probe = SERVICE_PROBES[service];
  if (!probe) {
    const why = UNWATCHABLE_SERVICES[service];
    return { outcome: "probe_undefined", note: why ?? "no free probe defined for this service" };
  }
  if (status === null) {
    return { outcome: "unreachable", note: "no answer from the provider" };
  }
  const text = (body || "").slice(0, 600);
  if (looksLikeEdgeBlock(status, text)) {
    return { outcome: "unreachable", note: "a proxy answered instead of the provider" };
  }
  if (status === 429) {
    return { outcome: "rate_limited", note: "provider asked us to slow down" };
  }
  if (status >= 500) {
    return { outcome: "provider_error", note: `provider error ${status}` };
  }
  if (probe.deadBody?.(text) && probe.dead.includes(status)) {
    return { outcome: "auth_failed", note: `provider rejected the key (${status})` };
  }
  if (probe.alive.includes(status) && (probe.aliveBody ? probe.aliveBody(text) : true)) {
    return { outcome: "ok", note: `${probe.endpoint} answered ${status}` };
  }
  if (probe.narrowBody?.(text)) {
    return { outcome: "restricted", note: "the key is alive but narrower than full access" };
  }
  if (probe.dead.includes(status)) {
    return { outcome: "auth_failed", note: `provider rejected the key (${status})` };
  }
  if (status === 402 || lower(text).includes("insufficient credit") || lower(text).includes("quota")) {
    return { outcome: "quota_exhausted", note: "the account has no quota left" };
  }
  return { outcome: "provider_error", note: `unexpected answer ${status}` };
}

/** Which list an outcome puts the key on, given where it already was. */
export function nextStatus(
  outcome: ProbeOutcome,
  previous: "working" | "stopped" | "unwatchable" | "unchecked",
): "working" | "stopped" | "unwatchable" | "unchecked" {
  switch (outcome) {
    case "ok":
    case "restricted":
      return "working";
    case "auth_failed":
    case "quota_exhausted":
      return "stopped";
    case "probe_undefined":
      return "unwatchable";
    default:
      return previous;
  }
}

/** Remove a stored value from any text that might be logged or returned. */
export function redactSecret(text: string, secret: string): string {
  if (!text) return "";
  let out = text;
  const parts = [secret, ...Object.values(parseCredential(secret))];
  for (const part of parts) {
    if (part && part.length >= 8) out = out.split(part).join("***");
  }
  return out;
}

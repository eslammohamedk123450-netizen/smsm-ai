// Cloudflare, called directly with the token the person put in his own vault.
//
// Cloudflare has no consent screen for us to own: API access is a token the person creates in his
// dashboard, scoped by template and permissions, and pasted once. So the connection is a vault
// entry, and this module is the only place that reads it: the value goes straight into the request
// header and is never returned, logged or shown.
//
// The scope we ask him to tick is read-only (Zone:Read, DNS:Read). A token that can only read is a
// token whose misuse is a read, and a proof run against his account cannot break anything he owns.
// Writes would be a second, separate decision and a separate action key.

export const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";

/** The vault slot a Cloudflare token lives in, and the action the entry declares. */
export const CLOUDFLARE_SLOT = "cloudflare.api_token";
export const CLOUDFLARE_ACTION = "read";

export type CloudflareFailure = "not_connected" | "token_refused" | "request_failed";

export class CloudflareError extends Error {
  constructor(readonly failure: CloudflareFailure, readonly detail = "") {
    super(failure);
    this.name = "CloudflareError";
  }
}

export interface CloudflareContext {
  supabase?: unknown;
  userId?: string;
  /** Injected in tests so the transport can be asserted without the network. */
  httpFetch?: typeof fetch;
}

type VaultClient = {
  rpc: (name: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
};

/** The person's own token, or null when there is no entry or no grant for this action. */
export async function readCloudflareToken(ctx: CloudflareContext): Promise<string | null> {
  const client = ctx.supabase as VaultClient | undefined;
  const userId = String(ctx.userId ?? "");
  if (!client?.rpc || !userId.trim()) return null;
  try {
    const { data, error } = await client.rpc("suly_service_vault_use_secret", {
      p_user_id: userId,
      p_slot_key: CLOUDFLARE_SLOT,
      p_action_key: CLOUDFLARE_ACTION,
    });
    if (error) return null;
    const token = typeof data === "string" ? data.trim() : "";
    return token || null;
  } catch {
    return null;
  }
}

/**
 * One request to Cloudflare with this person's token.
 *
 * Cloudflare answers 200 with `success: false` for a refused call as often as it answers 4xx, so the
 * body decides, not the status. A 401/403 means the token is dead or lacks the permission: that is
 * reported as `token_refused` and never retried, because retrying a refused credential is how a
 * person gets a security alert on his account.
 */
export async function cloudflareRequest(
  ctx: CloudflareContext,
  path: string,
  init: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown } = {},
): Promise<unknown> {
  const token = await readCloudflareToken(ctx);
  if (!token) throw new CloudflareError("not_connected");

  const doFetch = ctx.httpFetch ?? fetch;
  const response = await doFetch(`${CLOUDFLARE_API}${path}`, {
    method: init.method ?? "GET",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json",
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    signal: AbortSignal.timeout(15000),
  }).catch(() => {
    throw new CloudflareError("request_failed", "network");
  });

  const body = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (response.status === 401 || response.status === 403) {
    throw new CloudflareError("token_refused", String(response.status));
  }
  if (!body) throw new CloudflareError("request_failed", `http_${response.status}`);
  if (body.success === false) {
    // Cloudflare's own error strings name our request, never the person's data.
    const errors = Array.isArray(body.errors) ? body.errors : [];
    const first = errors[0] as Record<string, unknown> | undefined;
    const message = typeof first?.message === "string" ? first.message.slice(0, 160) : `http_${response.status}`;
    throw new CloudflareError("request_failed", message);
  }
  return body.result ?? null;
}

export interface CloudflareZone {
  id: string;
  name: string;
  status: string | null;
  paused: boolean;
}

export async function listZones(ctx: CloudflareContext): Promise<CloudflareZone[]> {
  const result = await cloudflareRequest(ctx, "/zones?per_page=50");
  const zones = Array.isArray(result) ? result : [];
  return zones.map((entry) => {
    const zone = entry as Record<string, unknown>;
    return {
      id: String(zone.id ?? ""),
      name: String(zone.name ?? ""),
      status: typeof zone.status === "string" ? zone.status : null,
      paused: zone.paused === true,
    };
  }).filter((zone) => zone.id && zone.name);
}

export interface CloudflareDnsRecord {
  type: string;
  name: string;
  content: string;
  proxied: boolean;
  ttl: number | null;
}

/** The zone's own id, looked up by name so a person can ask with the domain he knows. */
export async function zoneIdFor(ctx: CloudflareContext, zoneName: string): Promise<string | null> {
  const wanted = zoneName.trim().toLowerCase();
  if (!wanted) return null;
  const result = await cloudflareRequest(ctx, `/zones?name=${encodeURIComponent(wanted)}&per_page=5`);
  const zones = Array.isArray(result) ? result : [];
  for (const entry of zones) {
    const zone = entry as Record<string, unknown>;
    if (String(zone.name ?? "").toLowerCase() === wanted && typeof zone.id === "string") return zone.id;
  }
  return null;
}

export async function listDnsRecords(ctx: CloudflareContext, zoneId: string): Promise<CloudflareDnsRecord[]> {
  const result = await cloudflareRequest(ctx, `/zones/${encodeURIComponent(zoneId)}/dns_records?per_page=100`);
  const records = Array.isArray(result) ? result : [];
  return records.map((entry) => {
    const record = entry as Record<string, unknown>;
    return {
      type: String(record.type ?? ""),
      name: String(record.name ?? ""),
      content: String(record.content ?? ""),
      proxied: record.proxied === true,
      ttl: typeof record.ttl === "number" ? record.ttl : null,
    };
  }).filter((record) => record.type && record.name);
}

/** Whether the token itself is alive and what it may do, without touching a zone. */
export async function tokenStatus(ctx: CloudflareContext): Promise<{ status: string | null }> {
  const result = await cloudflareRequest(ctx, "/user/tokens/verify");
  const record = (result ?? {}) as Record<string, unknown>;
  return { status: typeof record.status === "string" ? record.status : null };
}

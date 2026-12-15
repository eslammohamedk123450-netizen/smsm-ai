// Supabase, read with the OAuth grant he gave by pressing a button.
//
// He asked for a button rather than a pasted token, and Supabase supports exactly that: our own
// OAuth app, his consent screen, access and refresh tokens on our callback. This module is the only
// place that turns that grant into a request: the access token goes into the Authorization header
// and is never returned, logged or shown, and an expired one is refreshed once and saved back.
//
// Read only, on purpose. The Management API can create and delete projects and run SQL; nothing here
// calls any of that. A write scope would be a second action key and a second decision, taken after a
// read has held on his real account.
//
// Base URL and permissions are Supabase's own: https://api.supabase.com, Bearer <PAT>, and
// GET /v1/projects requires the projects_read permission on the token.

import { readSupabaseOAuthApp, refreshAccessToken } from "../../../_shared/supabase_oauth.ts";

export const SUPABASE_API = "https://api.supabase.com/v1";

/** The OAuth grant this module reads. There is no second way in. */
export const SUPABASE_CONNECTION_RPC = "suly_supabase_connection_read";

export type SupabaseFailure = "not_connected" | "token_refused" | "rate_limited" | "request_failed";

export class SupabaseError extends Error {
  constructor(readonly failure: SupabaseFailure, readonly detail = "") {
    super(failure);
    this.name = "SupabaseError";
  }
}

export interface SupabaseContext {
  supabase?: unknown;
  userId?: string;
  /** Injected in tests so the transport can be asserted without the network. */
  httpFetch?: typeof fetch;
}

type VaultClient = {
  rpc: (name: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
};

export interface SupabaseGrant {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
}

/** The stored grant for this person, or null when they have not connected Supabase. */
export async function readSupabaseGrant(ctx: SupabaseContext): Promise<SupabaseGrant | null> {
  const client = ctx.supabase as VaultClient | undefined;
  const userId = String(ctx.userId ?? "");
  if (!client?.rpc || !userId.trim()) return null;
  try {
    const { data, error } = await client.rpc(SUPABASE_CONNECTION_RPC, { p_user_id: userId });
    if (error) return null;
    const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
    if (!row || row.connected !== true) return null;
    const accessToken = typeof row.access_token === "string" ? row.access_token.trim() : "";
    if (!accessToken) return null;
    return {
      accessToken,
      refreshToken: typeof row.refresh_token === "string" && row.refresh_token.trim() ? row.refresh_token.trim() : null,
      expiresAt: typeof row.token_expires_at === "string" ? row.token_expires_at : null,
    };
  } catch {
    return null;
  }
}

/** True when the access token is expired or about to be: a minute of slack, not zero. */
function needsRefresh(expiresAt: string | null): boolean {
  if (!expiresAt) return false;
  const at = Date.parse(expiresAt);
  return Number.isFinite(at) && at - 60_000 <= Date.now();
}

/**
 * The token a request should carry, refreshed once when it is stale.
 *
 * A refresh that fails means the grant is gone (he revoked it, or the token family expired), so the
 * caller hears "not connected" rather than a request that fails at Supabase with a 401.
 */
export async function readSupabaseToken(ctx: SupabaseContext): Promise<string | null> {
  const grant = await readSupabaseGrant(ctx);
  if (!grant) return null;
  if (!needsRefresh(grant.expiresAt)) return grant.accessToken;
  if (!grant.refreshToken) return grant.accessToken;

  const config = await readSupabaseOAuthApp(ctx.supabase as never);
  if (!config) return grant.accessToken;
  const refreshed = await refreshAccessToken(config, grant.refreshToken);
  if (!refreshed) return null;
  try {
    const client = ctx.supabase as VaultClient | undefined;
    await client?.rpc("suly_supabase_connection_save", {
      p_user_id: String(ctx.userId ?? ""),
      p_access_token: refreshed.accessToken,
      p_refresh_token: refreshed.refreshToken,
      p_token_expires_at: refreshed.expiresAt,
      p_scope: refreshed.scope,
      p_project_refs: refreshed.projectRefs,
    });
  } catch {
    // Saving the new token failed; the request can still run with the token we just received.
  }
  return refreshed.accessToken;
}

/** One read against the Management API. A refused token is reported and never retried. */
export async function supabaseRequest(ctx: SupabaseContext, path: string): Promise<unknown> {
  const token = await readSupabaseToken(ctx);
  if (!token) throw new SupabaseError("not_connected");

  const doFetch = ctx.httpFetch ?? fetch;
  const response = await doFetch(`${SUPABASE_API}${path}`, {
    method: "GET",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/json",
    },
    signal: AbortSignal.timeout(15000),
  }).catch(() => {
    throw new SupabaseError("request_failed", "network");
  });

  if (response.status === 401 || response.status === 403) throw new SupabaseError("token_refused", String(response.status));
  if (response.status === 429) throw new SupabaseError("rate_limited", "429");
  if (!response.ok) throw new SupabaseError("request_failed", `http_${response.status}`);
  return await response.json().catch(() => null);
}

export interface SupabaseProject {
  ref: string;
  name: string;
  region: string;
  status: string;
  organizationSlug: string | null;
}

export async function listProjects(ctx: SupabaseContext): Promise<SupabaseProject[]> {
  const result = await supabaseRequest(ctx, "/projects");
  const projects = Array.isArray(result) ? result : [];
  return projects.map((entry) => {
    const project = entry as Record<string, unknown>;
    return {
      ref: String(project.ref ?? ""),
      name: String(project.name ?? ""),
      region: String(project.region ?? ""),
      status: String(project.status ?? ""),
      organizationSlug: typeof project.organization_slug === "string" ? project.organization_slug : null,
    };
  }).filter((project) => project.ref && project.name);
}

export interface SupabaseOrganization {
  slug: string;
  name: string;
}

export async function listOrganizations(ctx: SupabaseContext): Promise<SupabaseOrganization[]> {
  const result = await supabaseRequest(ctx, "/organizations");
  const organizations = Array.isArray(result) ? result : [];
  return organizations.map((entry) => {
    const organization = entry as Record<string, unknown>;
    return {
      slug: String(organization.slug ?? ""),
      name: String(organization.name ?? ""),
    };
  }).filter((organization) => organization.slug);
}

// Supabase, read with the person's own personal access token from his vault.
//
// Supabase has no consent screen we can own for account access: the honest route is a scoped
// personal access token, created in his account page, limited to the organizations and projects he
// picks, and pasted once into his vault. This module is the only place that reads it: the value goes
// into the Authorization header and is never returned, logged or shown.
//
// Read only, on purpose. The Management API can create and delete projects and run SQL; nothing here
// calls any of that. A write scope would be a second action key and a second decision, taken after a
// read has held on his real account.
//
// Base URL and permissions are Supabase's own: https://api.supabase.com, Bearer <PAT>, and
// GET /v1/projects requires the projects_read permission on the token.

export const SUPABASE_API = "https://api.supabase.com/v1";

/** The vault slot a Supabase token lives in, and the action the entry declares. */
export const SUPABASE_SLOT = "supabase.pat";
export const SUPABASE_ACTION = "read";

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

/** The person's own token, or null when there is no entry or no grant for this action. */
export async function readSupabaseToken(ctx: SupabaseContext): Promise<string | null> {
  const client = ctx.supabase as VaultClient | undefined;
  const userId = String(ctx.userId ?? "");
  if (!client?.rpc || !userId.trim()) return null;
  try {
    const { data, error } = await client.rpc("suly_service_vault_use_secret", {
      p_user_id: userId,
      p_slot_key: SUPABASE_SLOT,
      p_action_key: SUPABASE_ACTION,
    });
    if (error) return null;
    const token = typeof data === "string" ? data.trim() : "";
    return token || null;
  } catch {
    return null;
  }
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

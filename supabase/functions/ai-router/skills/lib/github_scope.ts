// What our GitHub App can actually reach, asked of GitHub rather than assumed from us.
//
// He connected the app with access to one repository and then asked what it covers. Nothing in our
// own tables answers that: the row we store says "connected" and the installation id, and the
// repository list lives at GitHub. So the answer comes from the installation's own token -
// GET /installation/repositories - which is exactly the reach the app has, not the person's and not
// ours.
//
// Two things this module deliberately does not do: it never falls back to the user's token (a
// different, wider credential), and it never reports an empty list as a broken connection. An app
// installed with no repository ticked is installed and empty, and that is its own sentence.
import {
  createInstallationToken,
  listInstallationRepositories,
  readGithubApp,
  type InstallationRepository,
  type InstallationScope,
} from "../../../_shared/github_app.ts";
import { readGithubConnection } from "./github_rest.ts";

export type GithubScopeFailure = "not_connected" | "no_installation" | "app_not_configured" | "request_failed";

export type GithubScopeOutcome =
  | ({ ok: true } & InstallationScope)
  | { ok: false; unavailable: GithubScopeFailure };

type RpcClient = { rpc?: (name: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };

export interface ScopeContext {
  supabase?: unknown;
  userId?: string;
  /** Injected in tests so the two GitHub calls can be asserted without the network. */
  httpFetch?: typeof fetch;
}

/** The repositories this person's installation covers, with the installation's own permissions. */
export async function readGithubScope(ctx: ScopeContext): Promise<GithubScopeOutcome> {
  const connection = await readGithubConnection(ctx.supabase as RpcClient | null | undefined, String(ctx.userId ?? ""));
  if (!connection.ok) {
    return { ok: false, unavailable: connection.unavailable === "no_connection_service" ? "app_not_configured" : "not_connected" };
  }
  const installationId = connection.connection.installationId;
  if (!installationId) return { ok: false, unavailable: "no_installation" };

  const config = await readGithubApp(ctx.supabase as never);
  if (!config) return { ok: false, unavailable: "app_not_configured" };

  // The stub is the network for the length of one call; nothing else about the path changes.
  const realFetch = globalThis.fetch;
  if (ctx.httpFetch) (globalThis as unknown as { fetch: typeof fetch }).fetch = ctx.httpFetch;
  try {
    const scope = await listInstallationRepositories(config, installationId);
    if (!scope) return { ok: false, unavailable: "request_failed" };
    return { ok: true, ...scope };
  } catch {
    return { ok: false, unavailable: "request_failed" };
  } finally {
    if (ctx.httpFetch) (globalThis as unknown as { fetch: typeof fetch }).fetch = realFetch;
  }
}

/** The strongest thing the installation may do on this repository, in one word. */
export function accessLevel(permissions: InstallationRepository["permissions"]): string {
  if (permissions.admin) return "إدارة كاملة";
  if (permissions.maintain) return "صيانة";
  if (permissions.push) return "كتابة";
  if (permissions.triage) return "فرز";
  if (permissions.pull) return "قراءة";
  return "مفيش صلاحية";
}

/** The one line per repository that the answer is made of. */
export function repositoryLine(repository: InstallationRepository): string {
  const visibility = repository.private ? "خاص" : "عام";
  return `- ${repository.fullName} (${visibility}) — ${accessLevel(repository.permissions)}`;
}

/** Also used by the token check: minting is the same call, so a failure here is the same failure. */
export { createInstallationToken };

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
import { githubAccessAnswer } from "../../../_shared/github_access_answer.ts";
import {
  GITHUB_API,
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

/**
 * What may be said about this repository's access, given that nothing was attempted.
 *
 * A per-repository permission set that is entirely false is not evidence of "no access": on 14 Dec
 * the field said pull:false on suly-plus while a real contents read returned 200 with
 * contents=read. So a level only gets stated when GitHub actually reports one, and an empty set is
 * handed to the shared answer as untested rather than turned into a denial.
 */
export function accessPhrase(repository: InstallationRepository): string {
  const p = repository.permissions;
  if (p.admin || p.maintain || p.push || p.triage || p.pull) return accessLevel(p);
  return githubAccessAnswer({
    kind: "not_attempted",
    repository: repository.fullName,
    why: "مستوى الوصول اللي راجعها GitHub على الريبو ده مقفول، ولسه ماجربتش أقرأ منه",
  });
}

/** The one line per repository that the answer is made of. */
export function repositoryLine(repository: InstallationRepository): string {
  const visibility = repository.private ? "خاص" : "عام";
  return `- ${repository.fullName} (${visibility}) — ${accessPhrase(repository)}`;
}

export interface RepoAccess {
  /** True when the installation covers this repository at all. */
  inInstallation: boolean;
  /** The strongest permission the installation holds on it, in his words; null when not covered. */
  level: string | null;
  /** Every repository the installation does cover, so the sentence can name them. */
  repositories: string[];
}

/**
 * What the installation grants on one repository, from the installation's own list.
 *
 * This is the only thing allowed to answer "do I have access". A search result proves the
 * repository exists and nothing more, so a failure is explained from this list rather than guessed
 * from the error: not in the installation, in it but without read, or the list itself unreadable.
 */
export async function describeRepoAccess(ctx: ScopeContext, owner: string, repo: string): Promise<RepoAccess | null> {
  const wanted = `${owner}/${repo}`.toLowerCase();
  const scope = await readGithubScope(ctx);
  if (!scope.ok) return null;
  const repositories = scope.repositories.map((entry) => entry.fullName);
  const match = scope.repositories.find((entry) => entry.fullName.toLowerCase() === wanted);
  return {
    inInstallation: Boolean(match),
    level: match ? accessLevel(match.permissions) : null,
    repositories,
  };
}

export interface RepositoryWithRecency extends InstallationRepository {
  /** When the repository was last pushed to, from GitHub; null when that read did not answer. */
  pushedAt: string | null;
}

/**
 * The installation's repositories with the one fact that makes "newest first" possible.
 *
 * The installation list itself carries no timestamps, so each repository is read once with the same
 * installation token. Metadata read is granted to every installation regardless of what it was given
 * on contents, so this works even when the grant is empty - which is exactly the state his account
 * was in tonight. A read that fails leaves pushedAt null rather than dropping the repository.
 */
export async function repositoriesWithRecency(ctx: ScopeContext, repositories: InstallationRepository[]): Promise<RepositoryWithRecency[]> {
  const listed = repositories.slice(0, 10);
  // The stub is the network for the length of this call, including the token mint, so no part of the
  // path can quietly reach GitHub for real while a test thinks it is offline.
  const realFetch = globalThis.fetch;
  if (ctx.httpFetch) (globalThis as unknown as { fetch: typeof fetch }).fetch = ctx.httpFetch;
  try {
    const connection = await readGithubConnection(ctx.supabase as RpcClient | null | undefined, String(ctx.userId ?? ""));
    const config = await readGithubApp(ctx.supabase as never);
    const installationId = connection.ok ? connection.connection.installationId : null;
    const installation = config && installationId ? await createInstallationToken(config, installationId) : null;

    const readOne = async (repository: InstallationRepository): Promise<RepositoryWithRecency> => {
      if (!installation) return { ...repository, pushedAt: null };
      try {
        const response = await fetch(`${GITHUB_API}/repos/${repository.fullName}`, {
          headers: {
            accept: "application/vnd.github+json",
            authorization: `Bearer ${installation.token}`,
            "x-github-api-version": "2022-11-28",
          },
        });
        if (!response.ok) return { ...repository, pushedAt: null };
        const body = await response.json().catch(() => null) as Record<string, unknown> | null;
        const pushed = body && (typeof body.pushed_at === "string" ? body.pushed_at : typeof body.updated_at === "string" ? body.updated_at : "");
        return { ...repository, pushedAt: pushed ? String(pushed) : null };
      } catch {
        return { ...repository, pushedAt: null };
      }
    };

    const rows = await Promise.all(listed.map(readOne));
    // Newest first by GitHub's own timestamp; a repository whose read failed keeps its place at the
    // end rather than being shown with an invented date.
    return rows.sort((a, b) => {
      const at = a.pushedAt ? Date.parse(a.pushedAt) : Number.NEGATIVE_INFINITY;
      const bt = b.pushedAt ? Date.parse(b.pushedAt) : Number.NEGATIVE_INFINITY;
      if (at === bt) return 0;
      return bt - at;
    });
  } finally {
    if (ctx.httpFetch) (globalThis as unknown as { fetch: typeof fetch }).fetch = realFetch;
  }
}

/** Also used by the token check: minting is the same call, so a failure here is the same failure. */
export { createInstallationToken };

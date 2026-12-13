// Is the person's own account actually connected for each toolkit the catalog asks about?
//
// The catalog used to answer this from the needs text alone, so GitHub, calendar and Drive were
// greyed out whether or not he had connected anything. This module asks Composio, once per toolkit
// and once per request, and never per skill: 43 rows cost at most three calls.
//
// Every failure is reported, not thrown. A missing Composio key, no signed-in caller, or an HTTP
// error leaves that toolkit "unknown", which the catalog shows as "could not check" rather than
// claiming the account is missing or inventing one that is there. The page must still render.
import { COMPOSIO_TOOLKITS, isComposioAccountActive, listComposioAccounts, readComposioApiKey } from "../_shared/composio.ts";
import type { ConnectionState } from "./catalog.ts";

export type RpcClient = { rpc: (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }> };

function isToolkit(value: string): value is keyof typeof COMPOSIO_TOOLKITS {
  return Object.hasOwn(COMPOSIO_TOOLKITS, value);
}

/**
 * One Composio lookup per toolkit, all in parallel. Returns a map of toolkit to state; a toolkit
 * that could not be checked is present as "unknown" so the catalog can say so.
 */
export async function probeConnections(
  service: RpcClient | null,
  userId: string | null,
  toolkits: string[],
): Promise<Record<string, ConnectionState>> {
  const wanted = toolkits.filter(isToolkit);
  if (!service || !userId || wanted.length === 0) return {};
  // GitHub is ours now: the connection is the GitHub App he installed, and the vendor knows
  // nothing about it. Asking Composio here would report a connected account as missing.
  const github = wanted.includes("github")
    ? await Promise.resolve()
      .then(() => service.rpc("suly_github_connection_status", { p_user_id: userId }))
      .then(({ data, error }) => {
        if (error) return "unknown" as ConnectionState;
        const row = (Array.isArray(data) ? data[0] : data) as { connected?: boolean } | null;
        return (row?.connected === true ? "connected" : "none") as ConnectionState;
      })
      .catch(() => "unknown" as ConnectionState)
    : null;
  const google = wanted.filter((toolkit) => toolkit !== "github");
  const entries: Array<[string, ConnectionState]> = github ? [["github", github]] : [];
  if (google.length > 0) {
    let apiKey: string;
    try {
      apiKey = await readComposioApiKey(service);
    } catch {
      // No key means nothing can be checked for the Google toolkits at all; each of them falls
      // back to its own wording. GitHub's answer above stands on its own and is not affected.
      return Object.fromEntries(entries);
    }
    const googleEntries = await Promise.all(google.map(async (toolkit): Promise<[string, ConnectionState]> => {
      try {
        const accounts = await listComposioAccounts(apiKey, userId, toolkit);
        return [toolkit, accounts.some((account) => isComposioAccountActive(account)) ? "connected" : "none"];
      } catch {
        return [toolkit, "unknown"];
      }
    }));
    entries.push(...googleEntries);
  }
  return Object.fromEntries(entries);
}

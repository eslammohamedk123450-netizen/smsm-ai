// Which apps this account has connected, each read from whoever actually owns the connection.
//
// GitHub is ours now: the connection is the GitHub App the person installed, its token is in our
// vault, and the vendor knows nothing about it. Reading GitHub from the vendor therefore reports a
// connected account as missing, and the turn then sends him a connect link for an app he already
// installed. That is the same false claim connection_context.ts was written to stop, one layer up:
// it is not the wording that is wrong, it is who we asked.
//
// Google still runs through the vendor until our own Google app clears verification, so its three
// toolkits are still read there. Every read is independent: one side failing leaves the other
// side's answer intact, and the failed side stays absent from the map, which the block prints as
// "unknown" rather than "not connected".
import { getComposioConnectionStatus, readComposioApiKey, type ComposioToolkitKey } from "../_shared/composio.ts";
import { readGithubConnectionState } from "../_shared/github_app.ts";
import type { ConnectionState } from "./connection_context.ts";

type RpcClient = {
  rpc: (name: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
};

/** The three Google toolkits, from the vendor. Null means the read failed. */
async function readGoogleState(service: RpcClient, userId: string): Promise<ConnectionState | null> {
  try {
    const apiKey = await readComposioApiKey(service as unknown as { rpc: Function });
    const status = await getComposioConnectionStatus(apiKey, userId);
    return {
      gmail: { connected: status.gmail.connected },
      googledrive: { connected: status.googledrive.connected },
      googlecalendar: { connected: status.googlecalendar.connected },
    };
  } catch {
    return null;
  }
}

/** Every app this person has connected, as far as we could read it. */
export async function readConnectionState(service: RpcClient, userId: string): Promise<ConnectionState> {
  const [github, google] = await Promise.all([
    readGithubConnectionState(service, userId),
    readGoogleState(service, userId),
  ]);
  const state: ConnectionState = { ...(google ?? {}) };
  if (github) state.github = { connected: github.connected };
  return state;
}

export type { ComposioToolkitKey };

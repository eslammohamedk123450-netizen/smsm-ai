// Which apps this account has connected, each read from whoever actually owns the connection.
//
// GitHub is ours now: the connection is the GitHub App the person installed, its token is in our
// vault, and the vendor knows nothing about it. Reading GitHub from the vendor therefore reports a
// connected account as missing, and the turn then sends him a connect link for an app he already
// installed. That is the same false claim connection_context.ts was written to stop, one layer up:
// it is not the wording that is wrong, it is who we asked.
//
// Google used to be asked of the vendor on every reply, and that was the thing he saw himself on
// 14 Dec: «ليه دلوقتي كل شوية حد بيفتح الجيميل؟». Two call sites paid for it per agent turn (the
// connector surface and the prompt block), and the minute-long cache only hid the second one. It is
// gone. Neither side asks the vendor any more.
//
// What answers for Google now is our own record: a completed execution of one of that toolkit's
// tools in agent_tool_execution_log. That row only exists because a read he asked for actually ran,
// which is the strongest proof of a working connection we hold, and it costs one local query
// instead of an outbound call per reply. Both shapes count: a named skill (`gmail.search`) and the
// connector path (`connected_app`, whose result_summary names the toolkit). Measured on the live
// project on 17 Dec: 70 completed gmail rows and none under a `gmail.` tool name, because every
// mail read there went through the connector - reading only tool names would have called his
// working Gmail unknown.
//
// The state is "last observed", and the last observation can be a refusal: a run that the vendor
// answered with `not_connected` is the only thing allowed to say an app is not connected, and it is
// what keeps a completed row from claiming a connection that died a week ago. The newest row per
// toolkit decides, whichever kind it is.
//
// The direction it fails in matters more than the source: no record means the toolkit is absent
// from the map, and an absent toolkit prints as «مش معروف» - not as «مش موصول». A person who
// connected an app a minute ago and has not used it yet is unknown, and unknown forbids both
// claims and a connect link. Only a real tool run that fails with a not-connected answer is
// allowed to say the app is not connected, because that is the one place the vendor answered a
// question we were actually asking.
import type { ComposioToolkitKey } from "../_shared/composio.ts";
import { readGithubConnectionState } from "../_shared/github_app.ts";
import type { ConnectionState } from "./connection_context.ts";

type RpcClient = {
  rpc: (name: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
};

/** The store client, as much of it as this module touches. Absent in a misconfigured runtime. */
type ToolLogClient = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: string) => {
        eq: (column: string, value: string) => {
          order: (column: string, options: { ascending: boolean }) => {
            limit: (count: number) => PromiseLike<{ data: unknown; error: unknown }>;
          };
        };
      };
    };
  };
};

const TOOL_LOG_TABLE = "agent_tool_execution_log";

type ToolLogRow = { tool_name?: unknown; result_summary?: unknown; completed_at?: unknown };
/** Enough history to see a toolkit the person uses rarely, and one row per read at most. */
const TOOL_LOG_LIMIT = 400;

/**
 * The tool-name prefixes that belong to each Google toolkit. A row is a skill id such as
 * `gmail.search` or `calendar.list_events`, so the toolkit is the part before the first dot.
 */
const GOOGLE_TOOLKIT_PREFIXES: ReadonlyArray<{ key: ComposioToolkitKey; prefixes: readonly string[] }> = [
  { key: "gmail", prefixes: ["gmail."] },
  { key: "googledrive", prefixes: ["googledrive.", "google_drive.", "drive."] },
  { key: "googlecalendar", prefixes: ["googlecalendar.", "calendar."] },
];

/**
 * The three Google toolkits, from our own record of reads that actually completed. Null means the
 * local read failed, which the caller turns into «مش معروف» rather than an empty answer.
 */
async function readGoogleState(service: RpcClient, userId: string): Promise<ConnectionState | null> {
  const client = service as unknown as Partial<ToolLogClient>;
  if (typeof client.from !== "function") return null;
  try {
    const { data, error } = await (client as ToolLogClient)
      .from(TOOL_LOG_TABLE)
      .select("tool_name, result_summary, completed_at")
      .eq("user_id", userId)
      .order("completed_at", { ascending: false })
      .limit(TOOL_LOG_LIMIT);
    if (error) return null;
    const rows = Array.isArray(data) ? data as Array<ToolLogRow> : [];
    // Rows arrive newest first, so the first row that names a toolkit is that toolkit's newest
    // observation, and it is the one that decides.
    const decided = new Map<string, boolean>();
    for (const row of rows) {
      const summary = row?.result_summary && typeof row.result_summary === "object"
        ? row.result_summary as { toolkit?: unknown; reason?: unknown }
        : null;
      const fromName = typeof row?.tool_name === "string" ? row.tool_name : "";
      const summaryToolkit = typeof summary?.toolkit === "string" ? summary.toolkit : null;
      // The vendor's refusal is the one answer allowed to say an app is not connected; every other
      // row here only exists because a read actually ran.
      const refused = typeof summary?.reason === "string" && summary.reason === "not_connected";
      for (const { key, prefixes } of GOOGLE_TOOLKIT_PREFIXES) {
        if (decided.has(key)) continue;
        const named = summaryToolkit === key || prefixes.some((prefix) => fromName.startsWith(prefix));
        if (named) decided.set(key, !refused);
      }
    }
    const state: ConnectionState = {};
    for (const [key, connected] of decided) state[key as ComposioToolkitKey] = { connected };
    return state;
  } catch {
    return null;
  }
}

/** Every app this person has connected, as far as we could read it. No outbound call is made. */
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

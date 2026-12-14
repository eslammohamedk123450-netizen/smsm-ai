// Which tools count as a read of the person's own data, and when one has landed.
//
// Two bugs of the same shape lived in these two predicates, both invisible because the tests asserted
// the strings existed rather than what the functions answered.
//
//   1. Both opened with `if (/(?:whoami|status|connect)/i.test(name)) return false;`. The connector
//      read tool is named `connected_app.read`, and that name contains "connect", so the guard that
//      was written to notice a landed read rejected the very tool it was looking for. Every mailbox
//      guard downstream - the surface shrink and the repeat-read refusal - was dead code from the day
//      it was written, and on 14 Dec both languages read the same mailbox twice (gmail.unread, and
//      gmail.search failing twice) after the connector had already answered.
//   2. It only knew the shape a skill returns (`{ok:true, data:{messages}}`) and not the connector's
//      own (`{status:"executed", toolkit, tool, result}`), so even with the name fixed a connector
//      read would not have counted.
//
// The rule now: name the tools that report the connection itself, as an explicit set. A pattern that
// can match a longer name by accident is how this broke twice - the same mistake the door made when
// its media terms matched «اتكلم» inside «اتكلمنا».
import { hasVerifiableComposioReadResult } from "../_shared/composio.ts";

/** Tools that report the connection rather than reading the person's data. */
const CONNECTION_PROBES: ReadonlySet<string> = new Set(["connected_app.status"]);

export function isConnectionProbe(tool: string): boolean {
  return CONNECTION_PROBES.has(tool) || /whoami/i.test(tool);
}

/**
 * True when this tool's result is a read of the person's own data that actually returned something.
 *
 * `result` is what the router's execute() returned for the tool: the connector's
 * `{status:"executed", toolkit, tool, result}` or a skill's `{ok:true, data}`. Nothing here reads a
 * word out of the tool's name beyond the exact set above.
 */
export function connectorReadLanded(tool: string, result: unknown): boolean {
  if (isConnectionProbe(tool)) return false;
  // The connector's own result shape.
  const executed = result as { status?: string; result?: unknown } | null;
  if (executed?.status === "executed" && hasVerifiableComposioReadResult(executed.result)) return true;
  // A skill's result shape.
  const record = result as { data?: { records?: unknown; messages?: unknown; threads?: unknown }; result?: { records?: unknown }; ok?: boolean } | null;
  const records = record?.data?.records ?? record?.result?.records;
  if (Array.isArray(records)) return records.length > 0;
  if (record?.ok !== true) return false;
  const rows = record.data?.messages ?? record.data?.threads;
  return Array.isArray(rows) && rows.length > 0;
}

/** A read tool for the same service: the connector read, or the typed executor's own tools. */
export function sameServiceReadTool(name: string, toolkit: string | null): boolean {
  if (isConnectionProbe(name)) return false;
  if (name === "connected_app.read" || name === "connected_app.read_multiple") return true;
  if (!toolkit) return false;
  if (!name.startsWith(`${toolkit}.`)) return false;
  return !/(?:send|write|reply|draft|delete|archive|label|star|trash|move)/i.test(name);
}

// The connected-account path for the calendar and Drive skills.
//
// The person's own connected Google account is the only credential these skills use. There is no
// shared deployment token and no fallback: when the account is not connected the skill refuses in
// words, so nothing a person does can land in somebody else's calendar.
//
// The tool that runs is named by the skill (`GOOGLECALENDAR_EVENTS_LIST`), not chosen by a model
// from a natural-language description, so the exact tool path a skill declares is the tool that
// executes. `runComposioTool` refuses any slug outside the reviewed list.
import {
  COMPOSIO_TOOLKITS,
  isComposioAccountActive,
  listComposioAccounts,
  readComposioApiKey,
  runComposioTool,
  type ComposioToolkitKey,
} from "../../../_shared/composio.ts";

export type WorkspaceToolkit = "googlecalendar" | "googledrive";

export type WorkspaceFailure = "not_connected" | "ambiguous_account" | "tool_not_allowed" | "tool_failed" | "no_connection_service";

export class WorkspaceError extends Error {
  constructor(readonly failure: WorkspaceFailure) {
    super(failure);
  }
}

export interface WorkspaceContext {
  supabase: { rpc: (name: string) => Promise<{ data: unknown; error: unknown }> } | unknown;
}

function toolkitKey(toolkit: WorkspaceToolkit): ComposioToolkitKey {
  // Both names are registered in COMPOSIO_TOOLKITS; the cast keeps this module honest about that.
  return toolkit as ComposioToolkitKey;
}

/** True when this person has exactly one active account for the toolkit. */
export async function workspaceConnection(
  ctx: WorkspaceContext,
  toolkit: WorkspaceToolkit,
): Promise<{ connected: boolean; accounts: number }> {
  const supabase = ctx.supabase as { rpc?: (name: string) => Promise<{ data: unknown; error: unknown }> } | null;
  if (!supabase?.rpc) return { connected: false, accounts: 0 };
  let apiKey: string;
  try {
    apiKey = await readComposioApiKey(supabase as { rpc: Function });
  } catch {
    return { connected: false, accounts: 0 };
  }
  const accounts = await listComposioAccounts(apiKey, String((ctx as { userId?: string }).userId ?? ""), toolkitKey(toolkit));
  const active = accounts.filter((account) => isComposioAccountActive(account));
  return { connected: active.length === 1, accounts: active.length };
}

/**
 * Executes one named tool on this person's connected account.
 * Throws WorkspaceError so a skill can turn each failure into its own sentence.
 */
export async function runWorkspaceTool(
  ctx: WorkspaceContext & { userId?: string },
  toolkit: WorkspaceToolkit,
  slug: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const supabase = ctx.supabase as { rpc?: (name: string) => Promise<{ data: unknown; error: unknown }> } | null;
  if (!supabase?.rpc) throw new WorkspaceError("no_connection_service");
  let apiKey: string;
  try {
    apiKey = await readComposioApiKey(supabase as { rpc: Function });
  } catch {
    throw new WorkspaceError("no_connection_service");
  }
  const userId = String(ctx.userId ?? "");
  if (!userId) throw new WorkspaceError("not_connected");
  const outcome = await runComposioTool(apiKey, userId, toolkitKey(toolkit), slug, args);
  if (!outcome.ok) throw new WorkspaceError(outcome.unavailable);
  return outcome.result;
}

// ---------------------------------------------------------------------------
// Reading what the tools return
// ---------------------------------------------------------------------------

/** Composio returns the tool payload as an object or as a JSON string, depending on the toolkit. */
export function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
    } catch {
      return {};
    }
  }
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/** A list of records wherever the toolkit nested it: `items`, `files`, `result.items`, or the root. */
export function recordList(value: unknown, keys: string[]): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === "object");
  const record = asRecord(value);
  for (const key of keys) {
    const found = record[key];
    if (Array.isArray(found)) return found.filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === "object");
    if (found && typeof found === "object") {
      const nested = recordList(found, keys);
      if (nested.length > 0) return nested;
    }
  }
  return [];
}

export interface CalendarEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  location: string | null;
  attendees: string[];
  link: string | null;
}

function moment(value: unknown): string {
  const record = asRecord(value);
  if (typeof record.dateTime === "string") return record.dateTime;
  if (typeof record.date === "string") return record.date;
  return typeof value === "string" ? value : "";
}

export function normalizeEvent(raw: unknown): CalendarEvent {
  const record = asRecord(raw);
  const attendees = Array.isArray(record.attendees)
    ? record.attendees
      .map((entry) => (typeof entry === "string" ? entry : asRecord(entry).email))
      .filter((email): email is string => typeof email === "string" && email.length > 0)
    : [];
  return {
    id: typeof record.id === "string" ? record.id : "",
    title: typeof record.summary === "string" ? record.summary : "(بدون عنوان)",
    start: moment(record.start),
    end: moment(record.end),
    location: typeof record.location === "string" ? record.location : null,
    attendees,
    link: typeof record.htmlLink === "string" ? record.htmlLink : null,
  };
}

export interface BusyBlock {
  start: string;
  end: string;
}

/** Busy intervals out of a free/busy answer, whatever the toolkit wrapped them in. */
export function busyBlocks(value: unknown): BusyBlock[] {
  const record = asRecord(value);
  const blocks: BusyBlock[] = [];
  const push = (entry: unknown) => {
    const block = asRecord(entry);
    if (typeof block.start === "string" && typeof block.end === "string") blocks.push({ start: block.start, end: block.end });
  };
  if (Array.isArray(record.busy)) record.busy.forEach(push);
  const calendars = record.calendars;
  if (calendars && typeof calendars === "object" && !Array.isArray(calendars)) {
    for (const entry of Object.values(calendars as Record<string, unknown>)) {
      const busy = asRecord(entry).busy;
      if (Array.isArray(busy)) busy.forEach(push);
    }
  }
  const results = record.result ?? record.data;
  if (blocks.length === 0 && results !== undefined) return busyBlocks(results);
  return blocks;
}

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string | null;
  webViewLink: string | null;
  size: number | null;
}

export function normalizeDriveFile(raw: unknown): DriveFile {
  const record = asRecord(raw);
  const size = Number(record.size);
  return {
    id: typeof record.id === "string" ? record.id : "",
    name: typeof record.name === "string" ? record.name : "(بدون اسم)",
    mimeType: typeof record.mimeType === "string" ? record.mimeType : "application/octet-stream",
    modifiedTime: typeof record.modifiedTime === "string" ? record.modifiedTime : null,
    webViewLink: typeof record.webViewLink === "string" ? record.webViewLink : null,
    size: Number.isFinite(size) ? size : null,
  };
}

/** The gaps in a window that no busy block covers. */
export function freeWindows(timeMin: string, timeMax: string, busy: BusyBlock[], minMinutes = 15): BusyBlock[] {
  const from = new Date(timeMin).getTime();
  const to = new Date(timeMax).getTime();
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return [];
  const blocks = busy
    .map((block) => ({ start: new Date(block.start).getTime(), end: new Date(block.end).getTime() }))
    .filter((block) => Number.isFinite(block.start) && Number.isFinite(block.end))
    .sort((a, b) => a.start - b.start);
  const free: BusyBlock[] = [];
  let cursor = from;
  for (const block of blocks) {
    if (block.start > cursor) free.push({ start: new Date(cursor).toISOString(), end: new Date(block.start).toISOString() });
    cursor = Math.max(cursor, block.end);
  }
  if (cursor < to) free.push({ start: new Date(cursor).toISOString(), end: new Date(to).toISOString() });
  return free.filter((window) => (new Date(window.end).getTime() - new Date(window.start).getTime()) / 60000 >= minMinutes);
}

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------

const HAS_OFFSET = /(?:Z|[+-]\d{2}:?\d{2})$/i;

function zoneOffset(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" }).formatToParts(date);
    const name = parts.find((part) => part.type === "timeZoneName")?.value ?? "GMT";
    const offset = name.replace("GMT", "");
    return /^[+-]\d{2}:\d{2}$/.test(offset) ? offset : "+00:00";
  } catch {
    return "+00:00";
  }
}

/**
 * Google wants RFC 3339. A value that already carries an offset passes through untouched; a
 * wall-clock value without one is read in the person's own zone, so a time he says out loud cannot
 * land an hour off when the clocks change.
 */
export function toRfc3339(value: unknown, timeZone = "Africa/Cairo"): string | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  if (HAS_OFFSET.test(raw)) return Number.isNaN(new Date(raw).getTime()) ? null : raw;
  const local = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00` : raw;
  if (Number.isNaN(new Date(`${local}Z`).getTime())) return null;
  return `${local}${zoneOffset(new Date(`${local}Z`), timeZone)}`;
}

/** "10/12, 10:00" in the person's zone, with Latin digits so it reads the same everywhere. */
export function formatMoment(value: string, timeZone: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone,
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(date);
  } catch {
    return value;
  }
}

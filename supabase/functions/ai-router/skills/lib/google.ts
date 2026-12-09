// One Google Workspace client for the calendar and Drive skills.
//
// Every skill sends one kind of request to one documented Google endpoint, so the `toolPath` a
// skill declares is the path that actually runs: no natural-language tool selection and no
// provider-side guess about which call the person meant.
//
// Credentials: a per-user token supplied by the caller wins, then the function's own secret. A
// skill with neither refuses in plain Arabic instead of pretending it read something.

export type GoogleService = "calendar" | "drive";

export const CALENDAR_BASE = "https://www.googleapis.com/calendar/v3";
export const DRIVE_BASE = "https://www.googleapis.com/drive/v3";

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface GoogleClient {
  token: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}

export class GoogleHttpError extends Error {
  constructor(readonly status: number) {
    super(`google_http_${status}`);
  }
}

function secret(name: string): string {
  try {
    return (Deno.env.get(name) ?? "").trim();
  } catch {
    // The runner may have no environment access; a missing secret is not an error here.
    return "";
  }
}

/** The person's own token first, the deployment's secret second, nothing third. */
export function resolveGoogleToken(
  service: GoogleService,
  ctx: { googleAccessToken?: Partial<Record<GoogleService, string>> },
): string | null {
  const perUser = ctx.googleAccessToken?.[service];
  if (typeof perUser === "string" && perUser.trim()) return perUser.trim();
  const fromSecret = secret(service === "calendar" ? "GOOGLE_CALENDAR_TOKEN" : "GOOGLE_DRIVE_TOKEN");
  return fromSecret || null;
}

function headersFor(client: GoogleClient): Record<string, string> {
  return { Authorization: `Bearer ${client.token}`, Accept: "application/json" };
}

async function send(client: GoogleClient, url: string, init: RequestInit = {}): Promise<Response> {
  const fetchImpl = client.fetchImpl ?? fetch;
  const response = await fetchImpl(url, {
    ...init,
    headers: { ...headersFor(client), ...(init.headers ?? {}) },
    signal: init.signal ?? AbortSignal.timeout(client.timeoutMs ?? 15000),
  });
  if (!response.ok) throw new GoogleHttpError(response.status);
  return response;
}

export async function googleJson<T>(client: GoogleClient, url: string, init: RequestInit = {}): Promise<T> {
  const response = await send(client, url, init);
  const body = await response.text();
  return (body ? JSON.parse(body) : {}) as T;
}

async function googleText(client: GoogleClient, url: string): Promise<string> {
  return (await send(client, url)).text();
}

async function googleBytes(client: GoogleClient, url: string): Promise<Uint8Array> {
  return new Uint8Array(await (await send(client, url)).arrayBuffer());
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
 * Google wants RFC 3339. A value that already carries an offset is passed through untouched. A
 * wall-clock value without one is read in the person's own zone, so a time he says out loud cannot
 * land an hour off when the clocks change.
 */
export function toRfc3339(value: unknown, timeZone = "Africa/Cairo"): string | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  if (HAS_OFFSET.test(raw)) return Number.isNaN(new Date(raw).getTime()) ? null : raw;
  const local = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00` : raw;
  if (Number.isNaN(new Date(`${local}Z`).getTime())) return null;
  const offset = zoneOffset(new Date(`${local}Z`), timeZone);
  return `${local}${offset}`;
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

export interface BusyBlock {
  start: string;
  end: string;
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
// Calendar
// ---------------------------------------------------------------------------

export interface CalendarEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  location: string | null;
  attendees: string[];
  link: string | null;
}

function eventMoment(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const record = value as { dateTime?: unknown; date?: unknown };
  if (typeof record.dateTime === "string") return record.dateTime;
  if (typeof record.date === "string") return record.date;
  return "";
}

export function normalizeCalendarEvent(raw: unknown): CalendarEvent {
  const record = (raw ?? {}) as Record<string, unknown>;
  const attendees = Array.isArray(record.attendees)
    ? record.attendees
      .map((entry) => (entry && typeof entry === "object" ? (entry as { email?: unknown }).email : null))
      .filter((email): email is string => typeof email === "string" && email.length > 0)
    : [];
  return {
    id: typeof record.id === "string" ? record.id : "",
    title: typeof record.summary === "string" ? record.summary : "(بدون عنوان)",
    start: eventMoment(record.start),
    end: eventMoment(record.end),
    location: typeof record.location === "string" ? record.location : null,
    attendees,
    link: typeof record.htmlLink === "string" ? record.htmlLink : null,
  };
}

export async function listCalendarEvents(
  client: GoogleClient,
  options: { calendarId?: string; timeMin: string; timeMax: string; maxResults?: number; query?: string },
): Promise<CalendarEvent[]> {
  const calendarId = options.calendarId ?? "primary";
  const params = new URLSearchParams({
    timeMin: options.timeMin,
    timeMax: options.timeMax,
    singleEvents: "true",
    orderBy: "startTime",
    maxResults: String(options.maxResults ?? 25),
  });
  if (options.query) params.set("q", options.query);
  const url = `${CALENDAR_BASE}/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`;
  const body = await googleJson<{ items?: unknown[] }>(client, url);
  return (body.items ?? []).map(normalizeCalendarEvent);
}

export async function calendarBusy(
  client: GoogleClient,
  options: { calendarId?: string; timeMin: string; timeMax: string },
): Promise<BusyBlock[]> {
  const calendarId = options.calendarId ?? "primary";
  const body = await googleJson<{ calendars?: Record<string, { busy?: BusyBlock[] }> }>(
    client,
    `${CALENDAR_BASE}/freeBusy`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ timeMin: options.timeMin, timeMax: options.timeMax, items: [{ id: calendarId }] }),
    },
  );
  const busy = body.calendars?.[calendarId]?.busy ?? [];
  return busy.filter((block) => typeof block?.start === "string" && typeof block?.end === "string");
}

export async function createCalendarEvent(
  client: GoogleClient,
  options: {
    calendarId?: string;
    summary: string;
    description?: string;
    location?: string;
    start: string;
    end: string;
    timeZone?: string;
    attendees?: string[];
    notifyAttendees?: boolean;
  },
): Promise<CalendarEvent> {
  const calendarId = options.calendarId ?? "primary";
  // sendUpdates=none unless the person asked for the invitation to go out: putting something on a
  // calendar must never email a guest as a side effect.
  const sendUpdates = options.notifyAttendees === true && (options.attendees?.length ?? 0) > 0 ? "all" : "none";
  const url = `${CALENDAR_BASE}/calendars/${encodeURIComponent(calendarId)}/events?sendUpdates=${sendUpdates}`;
  const body = await googleJson<Record<string, unknown>>(client, url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      summary: options.summary,
      ...(options.description ? { description: options.description } : {}),
      ...(options.location ? { location: options.location } : {}),
      start: { dateTime: options.start, ...(options.timeZone ? { timeZone: options.timeZone } : {}) },
      end: { dateTime: options.end, ...(options.timeZone ? { timeZone: options.timeZone } : {}) },
      ...((options.attendees?.length ?? 0) > 0 ? { attendees: options.attendees!.map((email) => ({ email })) } : {}),
    }),
  });
  return normalizeCalendarEvent(body);
}

// ---------------------------------------------------------------------------
// Drive
// ---------------------------------------------------------------------------

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string | null;
  webViewLink: string | null;
  size: number | null;
}

export function normalizeDriveFile(raw: unknown): DriveFile {
  const record = (raw ?? {}) as Record<string, unknown>;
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

/** A single quote would end the Drive query string early; escape it instead of dropping the words. */
function escapeDriveQuery(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

export async function searchDriveFiles(
  client: GoogleClient,
  options: { query: string; maxResults?: number },
): Promise<DriveFile[]> {
  const params = new URLSearchParams({
    q: `trashed = false and fullText contains '${escapeDriveQuery(options.query)}'`,
    fields: "files(id,name,mimeType,modifiedTime,size,webViewLink)",
    pageSize: String(options.maxResults ?? 20),
    supportsAllDrives: "true",
    includeItemsFromAllDrives: "true",
    orderBy: "modifiedTime desc",
  });
  const body = await googleJson<{ files?: unknown[] }>(client, `${DRIVE_BASE}/files?${params.toString()}`);
  return (body.files ?? []).map(normalizeDriveFile);
}

export async function driveFileMetadata(client: GoogleClient, fileId: string): Promise<DriveFile> {
  const url = `${DRIVE_BASE}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size,modifiedTime,webViewLink&supportsAllDrives=true`;
  return normalizeDriveFile(await googleJson<Record<string, unknown>>(client, url));
}

const GOOGLE_DOC_EXPORTS: Record<string, string> = {
  "application/vnd.google-apps.document": "text/plain",
  "application/vnd.google-apps.spreadsheet": "text/csv",
  "application/vnd.google-apps.presentation": "text/plain",
};

function isTextMime(mimeType: string): boolean {
  return mimeType.startsWith("text/")
    || mimeType === "application/json"
    || mimeType === "application/xml"
    || mimeType === "application/csv";
}

/** The export format for a Google-native file, or null when the file is stored as bytes. */
export function exportMimeFor(mimeType: string): string | null {
  return GOOGLE_DOC_EXPORTS[mimeType] ?? null;
}

export async function readDriveFileText(
  client: GoogleClient,
  file: DriveFile,
): Promise<{ text: string; exported: boolean }> {
  const id = encodeURIComponent(file.id);
  const exportMime = exportMimeFor(file.mimeType);
  if (exportMime) {
    const text = await googleText(client, `${DRIVE_BASE}/files/${id}/export?mimeType=${encodeURIComponent(exportMime)}`);
    return { text, exported: true };
  }
  if (!isTextMime(file.mimeType)) throw new Error("binary_file");
  return { text: await googleText(client, `${DRIVE_BASE}/files/${id}?alt=media&supportsAllDrives=true`), exported: false };
}

export async function downloadDriveFile(
  client: GoogleClient,
  file: DriveFile,
): Promise<{ bytes: Uint8Array; mimeType: string; filename: string }> {
  const id = encodeURIComponent(file.id);
  const exportMime = exportMimeFor(file.mimeType);
  if (exportMime) {
    // A Google Doc has no bytes of its own; export a PDF, which is the file a person expects.
    const pdfMime = "application/pdf";
    const url = `${DRIVE_BASE}/files/${id}/export?mimeType=${encodeURIComponent(pdfMime)}`;
    return { bytes: await googleBytes(client, url), mimeType: pdfMime, filename: `${file.name}.pdf` };
  }
  const bytes = await googleBytes(client, `${DRIVE_BASE}/files/${id}?alt=media&supportsAllDrives=true`);
  return { bytes, mimeType: file.mimeType, filename: file.name };
}

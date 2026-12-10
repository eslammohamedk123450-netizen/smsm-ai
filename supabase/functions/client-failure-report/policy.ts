// supabase/functions/client-failure-report/policy.ts
//
// What a client may report, and what it may never report.
//
// The app knows things the server does not: that the request never left the phone, that the reply
// arrived and would not parse, that the stream died halfway. Those are failures the person reads the
// pressure sentence for, so they need a cause row like every other. But the app is the least
// trustworthy writer in the system, so the shape it may send is fixed here and nowhere else: a code
// from a closed list, a surface, a platform and version, and at most two hints.
//
// No free-text field, ever. A field a phone can fill with anything turns a cause table into a place
// where anybody can write anything, and every row would look exactly like a real one.

/** The failures the app can see and the server cannot. Closed: anything else is refused. */
export const CLIENT_FAILURE_CODES: ReadonlySet<string> = new Set([
  "offline",
  "timeout",
  "broken_reply",
  "empty_reply",
  "http_5xx",
  "sse_parse",
  "unknown_code",
]);

/** Where in the app the person was. */
export const SURFACES: ReadonlySet<string> = new Set(["chat", "media", "library", "auth"]);

/** Which client it was. */
export const PLATFORMS: ReadonlySet<string> = new Set(["ios", "android", "web"]);

/**
 * The limits, and they are the design rather than a starting point: twenty an hour and two hundred a
 * day per person is far above any real outage a person can sit through, and far below what it takes
 * to fill a table. The global ceiling is the backstop for a release that reports in a loop: it costs
 * a few rows a minute of noise, never an unbounded bill.
 */
export const HOUR_CAP = 20;
export const DAY_CAP = 200;
export const GLOBAL_HOUR_CAP = 5000;

/** How long a row lives. The purge job deletes anything older. */
export const RETENTION_DAYS = 30;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VERSION = /^[0-9]{1,3}(\.[0-9]{1,3}){0,2}([-+][A-Za-z0-9.]{1,20})?$/;

export interface ClientFailureInput {
  code: string;
  surface: string;
  platform: string;
  appVersion: string;
  /** The turn the person was waiting on, when there was one. A hint: it is never trusted as identity. */
  requestId: string | null;
  /** The device clock, kept as a hint. The row's own time is the server's. */
  occurredAt: string | null;
}

export type ParseResult =
  | { ok: true; value: ClientFailureInput }
  | { ok: false; reason: string };

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/**
 * Validate one report. Every refusal names the field and nothing else: the client is told what shape
 * is wrong, never what the server considers a real failure, and the person is told nothing at all.
 */
export function parseReport(body: Record<string, unknown>): ParseResult {
  const code = text(body.code, 40);
  if (!CLIENT_FAILURE_CODES.has(code)) return { ok: false, reason: "code" };
  const surface = text(body.surface, 20);
  if (!SURFACES.has(surface)) return { ok: false, reason: "surface" };
  const platform = text(body.platform, 20);
  if (!PLATFORMS.has(platform)) return { ok: false, reason: "platform" };
  const appVersion = text(body.app_version, 24);
  if (!VERSION.test(appVersion)) return { ok: false, reason: "app_version" };

  const rawRequestId = text(body.request_id, 64);
  const requestId = rawRequestId && UUID.test(rawRequestId) ? rawRequestId : null;

  const rawOccurredAt = text(body.occurred_at, 40);
  let occurredAt: string | null = null;
  if (rawOccurredAt) {
    const when = Date.parse(rawOccurredAt);
    // A device clock is a hint, and a hint that is not a time is dropped rather than stored.
    if (Number.isFinite(when)) occurredAt = new Date(when).toISOString();
  }

  return { ok: true, value: { code, surface, platform, appVersion, requestId, occurredAt } };
}

/** The row. `user_id` is passed in from the verified token and never read from the body. */
export function reportRow(userId: string, input: ClientFailureInput): Record<string, unknown> {
  return {
    user_id: userId,
    code: input.code,
    surface: input.surface,
    platform: input.platform,
    app_version: input.appVersion,
    request_id: input.requestId,
    occurred_at: input.occurredAt,
  };
}

/** Which limit, if any, this person has already reached. */
export function limitReached(hourCount: number, dayCount: number): "hour" | "day" | null {
  if (dayCount >= DAY_CAP) return "day";
  if (hourCount >= HOUR_CAP) return "hour";
  return null;
}

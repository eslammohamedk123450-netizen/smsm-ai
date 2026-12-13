// supabase/functions/_shared/read_path_probe.ts
//
// A probe for read turns, off unless someone turns it on.
//
// Measured 14 Dec 00:19: a paragraph summary over three mail rows reached the person as «قريت من الحساب
// فعلاً، بس ماقدرتش أكتب لك الرد». The rows existed, the summary call ran, and the answer still did not
// arrive. Nothing in the database said which step lost it, so this probe exists: one row per read turn,
// carrying flags and lengths only. It never carries his mail.
//
// It is safe to leave in because it is off by default and costs nothing when off: the setting is read
// only on a turn that completed a read, and a missing setting means no row. Turn it on with one row in
// system_settings (`key = 'read_path_probe'`, `value = 'on'`), and off again the same way, with no deploy.

export const READ_PATH_PROBE_SETTING = "read_path_probe";

/** Whether the probe is on, from the setting's own value. Anything but "on" is off. */
export function readPathProbeOn(settingValue: unknown): boolean {
  return String(settingValue ?? "").trim().toLowerCase() === "on";
}

export interface ReadPathProbeInput {
  requestId: string | null;
  connectorReadCompleted: boolean;
  composedChars: number;
  recordsCount: number;
  summaryRequested: boolean;
  summaryRan: boolean;
  summaryGuard: string | null;
  withheldBy: string | null;
  beforeChars: number;
  afterChars: number;
}

/**
 * The row the probe writes. Counts and flags only: no message text, no subject, no sender, nothing that
 * could put his inbox in a diagnostic table. `composedChars = 0` with `connectorReadCompleted` true is
 * the signature of the bug this exists to find: the read worked and no answer was composed from it.
 */
export function readPathProbeRow(input: ReadPathProbeInput): Record<string, unknown> {
  return {
    request_id: input.requestId,
    connector_read_completed: input.connectorReadCompleted,
    composed_chars: input.composedChars,
    records_count: input.recordsCount,
    summary_requested: input.summaryRequested,
    summary_ran: input.summaryRan,
    summary_guard: input.summaryGuard,
    withheld_by: input.withheldBy,
    content_before_chars: input.beforeChars,
    content_after_chars: input.afterChars,
    filter_changed: input.beforeChars !== input.afterChars,
  };
}

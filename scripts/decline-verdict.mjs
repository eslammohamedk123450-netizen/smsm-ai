// The rule that decides whether a decline is a problem, kept apart from the code that asks.
//
// Measured 21 Dec: the direct path declined `no_key` forty times on 17 Dec and eight to fourteen times
// a day after, all of it written to `suly_message_model_log`, and nothing read that table - not a
// select in any code, not a view, not a script. The refusals were found by someone looking at the
// table for a different reason, four days late.
//
// Two arms, because one is not enough, and this is the sentence that has to survive:
// A guard that measures a number does not know the number is missing.
//
// Until 16 Dec the table's CHECK constraint did not allow `declined`, so every refusal was rejected
// and the rejection was swallowed; then the message_id foreign key rejected whole inserts from the
// site page. A volume check ("more than N an hour") would have been green through all of it, because
// the number it measures was zero. So the liveness arm asks the other question: turns wrote rows in
// the last day, and none of them on the direct path - which is either the row not being written or
// the path being shut, and both are worth a person's attention.

/**
 * Any decline in an hour is red: the threshold is zero.
 *
 * Measured over the four days to 21 Dec, every row on this path was `no_key`, and every day was one
 * burst inside one hour (8, 14, 4, 4, 1) - never spread. So the number to compare against is not an
 * average; an average is the shape that hides a burst. The worst day sits outside that window (forty
 * rows on 17 Dec), which is why the query carries seven days of context beside the hour it judges.
 */
export const DECLINE_THRESHOLD_PER_HOUR = 0;

// Two windows, and they are different on purpose. Read this before changing either one.
//
// The ALERT window is one hour: a burst is one hour. Measured, every day in the data was a single
// burst inside a single hour (8, 14, 4, 4, 1), never a spread. Widening the alert to seven days would
// make one decline turn a whole week red, and "greater than zero per hour" would stop meaning
// anything - a monitor that is always red is a monitor nobody reads.
//
// The CONTEXT window is seven days: it never fires anything. It rides in the report so the person
// reading the alert sees the week beside the hour («seven days: no_key 71; worst hour in the week:
// 40») and does not have to go and look. It is also the window the worst day sits in: forty rows on
// 17 Dec, outside a four-day look.
//
// So: `interval '1 hour'` decides, `interval '7 days'` explains. If you see both in one file, neither
// is a mistake.

/**
 * Judge the counts. Pure: no clock, no network, so a planted case is the same call production makes.
 *
 * `counts` is what the query returns:
 *   { branches: [{ branch, n }], direct_path_24h, all_24h }
 */
export function declineVerdict(counts, options = {}) {
  const threshold = Number(options.threshold ?? DECLINE_THRESHOLD_PER_HOUR);
  const branches = Array.isArray(counts?.branches) ? counts.branches : [];
  const reasons = [];
  for (const entry of branches) {
    const n = Number(entry?.n ?? 0);
    if (!Number.isFinite(n)) continue;
    if (n > threshold) {
      reasons.push({ arm: "volume", branch: String(entry?.branch ?? "?"), n, threshold });
    }
  }
  const directPath = Number(counts?.direct_path_24h ?? 0);
  const all = Number(counts?.all_24h ?? 0);
  if (Number.isFinite(directPath) && Number.isFinite(all) && directPath === 0 && all > 0) {
    reasons.push({ arm: "liveness", direct_path_24h: directPath, all_24h: all });
  }
  return { red: reasons.length > 0, reasons };
}

/**
 * The week beside the hour, for the event only. It never decides anything: a seven-day total would
 * average a burst away, and the alarm is about one hour.
 */
export function declineContextText(counts) {
  const week = Array.isArray(counts?.branches_7d) ? counts.branches_7d : [];
  const worst = Number(counts?.worst_hour_7d ?? 0);
  if (week.length === 0 && !Number.isFinite(worst)) return "";
  const parts = week.map((entry) => `${entry?.branch ?? "?"} ${entry?.n ?? 0}`);
  return `seven days: ${parts.join(", ") || "no declines"}; worst hour in the week: ${Number.isFinite(worst) ? worst : "?"}`;
}

/** One line a person can read, and the line a Sentry event carries. */
export function declineReasonText(reasons) {
  return reasons
    .map((reason) =>
      reason.arm === "volume"
        ? `the direct path declined ${reason.branch} ${reason.n} times in the last hour (over ${reason.threshold})`
        : `the direct path wrote no rows in 24 hours while ${reason.all_24h} other rows were written: the row is not landing, or the path is shut`,
    )
    .join("; ");
}

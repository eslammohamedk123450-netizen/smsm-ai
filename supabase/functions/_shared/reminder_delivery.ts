// What the scheduler does with a reminder job, as a pure decision so it is testable without a
// database, a queue or a clock.
//
// A reminder is not a task: no model, no plan, no billing. It is the text he asked to be reminded
// of, delivered at the time he named. The job row is the record either way - completed with the
// sentence he should have received, or failed with the scheduler's own reason - so a reminder that
// did not arrive can be reported from evidence instead of memory.

export type ReminderJobRecord = {
  id: string;
  user_id: string;
  payload: unknown;
};

export type ReminderDelivery =
  | { ok: true; result: Record<string, unknown> }
  | { ok: false; errorCode: string; errorMessage: string };

/** The one line a person reads when a reminder fires. */
export function reminderSentence(text: string): string {
  return `تذكير: ${text.trim()}`;
}

export function readReminderJob(job: ReminderJobRecord, now: Date = new Date()): ReminderDelivery {
  const payload = job.payload && typeof job.payload === "object" && !Array.isArray(job.payload)
    ? job.payload as Record<string, unknown>
    : {};
  const userId = typeof payload.user_id === "string" ? payload.user_id : "";
  const text = typeof payload.text === "string" ? payload.text.trim() : "";
  const at = typeof payload.at === "string" ? payload.at : "";

  // A payload that does not belong to this user is not delivered to them.
  if (!userId || userId !== job.user_id) {
    return { ok: false, errorCode: "reminder_user_mismatch", errorMessage: "The queued reminder does not belong to this user." };
  }
  if (!text) {
    return { ok: false, errorCode: "reminder_empty", errorMessage: "The queued reminder has no text to deliver." };
  }
  if (!at || Number.isNaN(Date.parse(at))) {
    return { ok: false, errorCode: "reminder_bad_time", errorMessage: "The queued reminder has no readable time." };
  }

  return {
    ok: true,
    result: {
      response: reminderSentence(text),
      reminder: true,
      at: new Date(at).toISOString(),
      delivered_at: now.toISOString(),
    },
  };
}

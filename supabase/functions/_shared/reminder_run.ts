// supabase/functions/_shared/reminder_run.ts
//
// One reminder, one line, one string.
//
// Measured on 16 Dec: «بعد ٤ دقايق قوليلي أتصل بأمي» created a task titled «أتصل بأمي», and its run
// handed the brief to a model, which tried to make the call, failed for want of a calling tool, and
// produced a report. The run's summary, the text delivered to his chat and the job's result.response
// were then three different sentences about one event, and the vaguest of them is the one he read.
//
// A reminder is not that. Its line is its title, the same string is written to the run, delivered to
// the chat and reported on the job, and no model is asked for it - so a reminder is one line by
// construction rather than by prompt.

export function reminderLine(title: string): string {
  const clean = String(title ?? "").replace(/\s+/g, " ").trim();
  return clean.length > 0 ? `تذكير: ${clean}` : "تذكير";
}

/** The one string a reminder run writes, delivers and reports. */
export function reminderRunOutcome(title: string): { summary: string; delivered: string; response: string } {
  const line = reminderLine(title);
  return { summary: line, delivered: line, response: line };
}

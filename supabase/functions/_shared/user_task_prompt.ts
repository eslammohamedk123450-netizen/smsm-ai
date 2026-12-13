// The words a scheduled task run is given.
//
// A task run is not a chat message. The person is not here, nobody will answer a question, and the
// next run has to be able to pick up where this one stopped. So the prompt says exactly that: do
// the work now, do not wait for a reply, and leave one short report. Continuity comes from the
// previous run's report, which travels with the next run.

export type UserTaskCadence = "manual" | "once" | "daily" | "weekly" | "every_hours";

export interface UserTaskRunInput {
  title: string;
  brief: string;
  cadence: UserTaskCadence | string;
  timezone: string | null;
  runCount: number;
  lastSummary: string | null;
  /** The clock the run is happening on, so the model is never guessing today's date. */
  now?: Date;
}

export interface UserTaskPayload {
  userId: string;
  taskId: string;
  runId: string;
  objective: string;
}

const CADENCE_WORDS: Record<string, string> = {
  daily: "كل يوم",
  weekly: "كل أسبوع",
  every_hours: "كل كام ساعة",
  once: "مرة واحدة",
  manual: "لما يطلبها هو بس",
};

function localClock(now: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat("ar-EG", {
      dateStyle: "full",
      timeStyle: "short",
      timeZone: timezone,
    }).format(now);
  } catch {
    return now.toISOString();
  }
}

export function buildUserTaskPrompt(input: UserTaskRunInput): string {
  const timezone = (input.timezone ?? "").trim() || "Africa/Cairo";
  const now = input.now ?? new Date();
  const cadence = CADENCE_WORDS[String(input.cadence ?? "").trim()] ?? String(input.cadence ?? "").trim();
  const previous = (input.lastSummary ?? "").trim();
  const runNumber = Math.max(1, Number(input.runCount) || 1);

  const lines = [
    "دي مش رسالة في الشات. دي مهمة هو عملها بنفسه وسابها للوكيل يرجع لها لوحده، فمفيش حد هنا يرد عليك.",
    "",
    `المهمة: ${input.title.trim()}`,
    `المطلوب فيها: ${input.brief.trim()}`,
    `بتترجع: ${cadence || "لما يطلبها"} · الوقت دلوقتي: ${localClock(now, timezone)} (${timezone})`,
    `دي المرة رقم ${runNumber} اللي بتشتغل فيها على المهمة.`,
  ];

  if (previous) {
    lines.push(
      "",
      "آخر مرة خلصت وانت قلت:",
      previous,
      "",
      "كمّل من هنا. متعيدش الشغل اللي خلص، ومتكررش نفس التقرير.",
    );
  } else {
    lines.push("", "دي أول مرة تشتغل فيها على المهمة، فابدأ من أول خطوة.");
  }

  lines.push(
    "",
    "القواعد:",
    "- نفّذ المطلوب دلوقتي بالأدوات اللي معاك. القراءة والبحث والتحضير من غير استئذان.",
    "- أي حاجة محتاجة موافقته الصريحة (إرسال، حذف، تعديل في حساب، فلوس) متعملهاش. اكتب في سطر واحد إنها مستنية موافقته وإيه بالظبط اللي محتاج يوافق عليه.",
    "- متسألش سؤال وتستنى رد. لو ناقصك حاجة متعرفش تجيبها، قول إنها ناقصة وكمّل اللي تقدر عليه.",
    "- لو المهمة خلصت خلاص ومفيش شغل جديد، قول كده في سطر واحد. متخترعش شغل عشان يبان إنك شغال.",
    "- اختم بتقرير قصير بالمصري، ٦ سطور كتير: عملت إيه، اتغير إيه، واللي جاي. من غير مقدمات ولا سلام.",
  );

  return lines.join("\n");
}

/** The report as it is stored and sent: whole lines, never cut mid-word, never empty. */
export function taskReportSummary(text: string, maxChars = 1200): string {
  const clean = String(text ?? "").replace(/\r\n/g, "\n").trim();
  if (!clean) return "";
  if (clean.length <= maxChars) return clean;

  const cut = clean.slice(0, maxChars);
  const lastBreak = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(". "), cut.lastIndexOf("، "));
  const body = lastBreak > maxChars * 0.6 ? cut.slice(0, lastBreak) : cut;
  return `${body.trimEnd()}…`;
}

/** The queue row a scheduled task puts on the agent queue, read strictly. */
export function readUserTaskPayload(job: { id?: unknown; user_id?: unknown; payload?: unknown }): UserTaskPayload | null {
  const payload = job.payload && typeof job.payload === "object" && !Array.isArray(job.payload)
    ? job.payload as Record<string, unknown>
    : {};
  const isUuid = (value: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

  const userId = typeof payload.user_id === "string" ? payload.user_id : "";
  const taskId = typeof payload.task_id === "string" ? payload.task_id : "";
  const runId = typeof payload.run_id === "string" ? payload.run_id : "";
  const objective = typeof payload.objective === "string" ? payload.objective.trim() : "";
  const jobUserId = typeof job.user_id === "string" ? job.user_id : "";

  if (!isUuid(userId) || userId !== jobUserId) return null;
  if (!isUuid(taskId) || !isUuid(runId)) return null;
  if (!objective || objective.length > 8000) return null;

  return { userId, taskId, runId, objective };
}

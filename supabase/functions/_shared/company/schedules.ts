/**
 * The company's clock: a schedule that sends work by itself, and can be
 * stopped with a reason.
 *
 * A company that acts on its own is only safe if it can be turned off and if
 * turning it off leaves a sentence behind. So the rules here are small and
 * deliberately strict: stopping without a reason is refused in his words, a
 * stopped schedule never fires, and the reason is cleared only when it is
 * running again. The table in the migration carries the same rule as a
 * constraint, so a writer that skips this module still cannot leave a schedule
 * silent.
 *
 * Everything here is pure: it takes a clock and returns a schedule, so the
 * rules are tested without a database or a timer.
 */

import { CompanyInputError } from "./roster.ts";
import { scheduleOccurrenceKey } from "./idempotency.ts";

export type ScheduleStatus = "active" | "stopped";

export type CompanySchedule = {
  id: string;
  companyId: string;
  userId: string;
  /** What the schedule sends when it fires, in his words. */
  objective: string;
  /** The wall clock he set, "HH:MM" in `timezone`. */
  atTime: string;
  /** His clock, so a server in another zone cannot shift his 9am. */
  timezone: string;
  status: ScheduleStatus;
  /** Why it stopped. Required while stopped, null while running. */
  stoppedReason: string | null;
  stoppedAt: string | null;
  lastRunAt: string | null;
  lastTaskId: string | null;
  createdAt: string;
  updatedAt: string;
};

/** The window a tick may land in and still count as that occurrence. */
export const SCHEDULE_WINDOW_MINUTES = 30;

function clean(text: unknown): string {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

/** "20:00" and "8:00 PM" are the same time; anything else is not a time. */
export function minutesOf(atTime: string): number | null {
  const match = /^(\d{1,2}):(\d{2})\s*(am|pm)?$/i.exec(clean(atTime));
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const suffix = (match[3] ?? "").toLowerCase();
  if (suffix === "pm" && hour < 12) hour += 12;
  if (suffix === "am" && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

/** The clock time as the table stores it, or a refusal in his words. */
export function normalizedTime(atTime: string): string {
  const minutes = minutesOf(atTime);
  if (minutes === null) throw new CompanyInputError("الوقت مش مفهوم. اكتبه كده: 20:00.");
  const hour = String(Math.floor(minutes / 60)).padStart(2, "0");
  const minute = String(minutes % 60).padStart(2, "0");
  return `${hour}:${minute}`;
}

/**
 * Stop a schedule, and say why.
 *
 * A stop with no reason is the state he cannot act on: the company is quiet and
 * nothing tells him whether the cap ran out, a channel broke, or he turned it
 * off himself. So it is refused here rather than written as an empty row.
 */
export function stopSchedule(schedule: CompanySchedule, reason: unknown, at: string): CompanySchedule {
  const why = clean(reason);
  if (!why) throw new CompanyInputError("لازم تقول السبب: الشركة مش هتوقف من غير سبب مكتوب.");
  return {
    ...schedule,
    status: "stopped",
    stoppedReason: why,
    stoppedAt: at,
    updatedAt: at,
  };
}

/** Running again clears the reason, because a running schedule has none. */
export function resumeSchedule(schedule: CompanySchedule, at: string): CompanySchedule {
  return { ...schedule, status: "active", stoppedReason: null, stoppedAt: null, updatedAt: at };
}

/**
 * True when this tick is the schedule's occurrence: it is running, and the
 * clock is inside the window that starts at the time he set.
 */
export function scheduleDue(
  schedule: CompanySchedule,
  now: { minutes: number },
  windowMinutes = SCHEDULE_WINDOW_MINUTES,
): boolean {
  if (schedule.status !== "active") return false;
  const at = minutesOf(schedule.atTime);
  if (at === null) return false;
  const since = now.minutes - at;
  return since >= 0 && since < windowMinutes;
}

/**
 * The key one occurrence sends with: the schedule and the minute. Two ticks of
 * the same schedule in the same minute are one order, and tomorrow's is
 * another, which is what makes a retried fire idempotent.
 */
export function occurrenceKeyFor(schedule: CompanySchedule, at: string): string {
  return scheduleOccurrenceKey(schedule.id, at);
}

/** What he reads about a stopped schedule, in one line. */
export function scheduleLine(schedule: CompanySchedule): string {
  if (schedule.status === "stopped") {
    return `متوقف الساعة ${schedule.atTime} — السبب: ${clean(schedule.stoppedReason) || "مفيش سبب متسجل"}`;
  }
  return `شغال كل يوم الساعة ${schedule.atTime}`;
}

/** The clock reading a tick compares against, in the schedule's own zone. */
export function minutesInZone(now: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? "0");
  return (hour === 24 ? 0 : hour) * 60 + minute;
}

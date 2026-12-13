/**
 * What a company has spent today, read from the task rows it already writes.
 *
 * The cap needs one number per company per day, and it must be the same number
 * he can see: a task row carries its own budget, so the day's spend is the sum
 * of what today's finished and running orders were charged, not a second
 * accounting path that could disagree with them.
 *
 * "Today" is his day in Cairo, so a company working at 11pm is still spending
 * the same day it started, and the day rolls over at his midnight rather than
 * the server's.
 */

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { COMPANY_TIMEZONE, dayInCairo } from "./daybook.ts";

/** Cairo's offset from UTC at a given instant, in minutes. */
function offsetMinutes(at: Date): number {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: COMPANY_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? "0");
  const hour = get("hour") === 24 ? 0 : get("hour");
  const wallClock = Date.UTC(get("year"), get("month") - 1, get("day"), hour, get("minute"), get("second"));
  return Math.round((wallClock - at.getTime()) / 60000);
}

/** The instant his day began, as an ISO string the database can compare. */
export function cairoDayStart(day: string): string {
  const wall = new Date(`${day}T00:00:00Z`);
  // Twice, because the offset at the guessed instant can differ from the offset
  // at midnight on the day a clock changes.
  let instant = new Date(wall.getTime() - offsetMinutes(wall) * 60000);
  instant = new Date(wall.getTime() - offsetMinutes(instant) * 60000);
  return instant.toISOString();
}

/** The day after, so a day's spend has an end as well as a start. */
export function nextDay(day: string): string {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + 1);
  return at.toISOString().slice(0, 10);
}

/** What one stored task was charged, from its own budget. */
export function spentOfTask(result: unknown): number {
  const budget = (result as { budget?: { spent?: unknown } } | null | undefined)?.budget;
  const spent = Number(budget?.spent);
  return Number.isFinite(spent) && spent > 0 ? spent : 0;
}

/**
 * The credits this company has spent on his day. Zero when it has not worked,
 * which is the honest answer for a company whose day has not started.
 */
export async function spentToday(
  client: SupabaseClient,
  input: { userId: string; companyId: string; day?: string; now?: Date },
): Promise<number> {
  const now = input.now ?? new Date();
  const day = input.day ?? dayInCairo(now.toISOString());
  const { data, error } = await client
    .from("company_tasks")
    .select("result")
    .eq("user_id", input.userId)
    .eq("company_id", input.companyId)
    .gte("created_at", cairoDayStart(day))
    .lt("created_at", cairoDayStart(nextDay(day)));
  if (error) throw new Error("could not read the company's spend today");
  return (data ?? []).reduce((sum: number, row: { result?: unknown }) => sum + spentOfTask(row.result), 0);
}

import { CompanyInputError } from "./roster.ts";
import {
  minutesInZone,
  minutesOf,
  normalizedTime,
  occurrenceKeyFor,
  resumeSchedule,
  scheduleDue,
  scheduleLine,
  stopSchedule,
} from "./schedules.ts";
import type { CompanySchedule } from "./schedules.ts";

/**
 * A company that acts on its own is only safe if it can be turned off and if
 * turning it off leaves a sentence behind. These tests hold the clock (it fires
 * in the window he set, and not before) and the stop (no reason, no stop), which
 * are the two rules everything else rests on.
 */

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function schedule(overrides: Partial<CompanySchedule> = {}): CompanySchedule {
  return {
    id: "0d0f6d2e-8a3b-4f4a-9a1e-3f1f0f3f9a11",
    companyId: "5f0f6d2e-8a3b-4f4a-9a1e-3f1f0f3f9a22",
    userId: "user-1",
    objective: "ابعت تقرير المبيعات",
    atTime: "20:00",
    timezone: "Africa/Cairo",
    status: "active",
    stoppedReason: null,
    stoppedAt: null,
    lastRunAt: null,
    lastTaskId: null,
    createdAt: "2026-12-13T00:00:00.000Z",
    updatedAt: "2026-12-13T00:00:00.000Z",
    ...overrides,
  };
}

Deno.test("a schedule cannot be stopped without a reason, and says so in his words", () => {
  for (const reason of ["", "   ", null, undefined]) {
    let refused: unknown = null;
    try {
      stopSchedule(schedule(), reason, "2026-12-13T20:05:00.000Z");
    } catch (error) {
      refused = error;
    }
    assert(refused instanceof CompanyInputError, `a stop with reason ${JSON.stringify(reason)} was accepted`);
    assert(/السبب/.test((refused as Error).message), "the refusal does not ask for the reason");
  }
});

Deno.test("a stopped schedule carries the reason, and a stopped schedule never fires", () => {
  const stopped = stopSchedule(schedule(), "  سقف الصرف خلص  ", "2026-12-13T20:05:00.000Z");
  assert(stopped.status === "stopped", "the schedule is not stopped");
  assert(stopped.stoppedReason === "سقف الصرف خلص", `the reason was not kept clean: ${stopped.stoppedReason}`);
  assert(stopped.stoppedAt === "2026-12-13T20:05:00.000Z", "the stop has no time");
  assert(!scheduleDue(stopped, { minutes: minutesOf("20:00") as number }), "a stopped schedule fired anyway");
  assert(scheduleLine(stopped).includes("سقف الصرف خلص"), `the line hides the reason: ${scheduleLine(stopped)}`);
});

Deno.test("running again clears the reason, because a running schedule has none", () => {
  const stopped = stopSchedule(schedule(), "اتوقفت بنفسي", "2026-12-13T20:05:00.000Z");
  const resumed = resumeSchedule(stopped, "2026-12-14T09:00:00.000Z");
  assert(resumed.status === "active", "the schedule did not restart");
  assert(resumed.stoppedReason === null && resumed.stoppedAt === null, "a running schedule still carries a stop reason");
  assert(scheduleDue(resumed, { minutes: minutesOf("20:00") as number }), "a restarted schedule does not fire at its time");
});

Deno.test("it fires inside the window it was given, and not before it", () => {
  const active = schedule();
  assert(!scheduleDue(active, { minutes: minutesOf("19:59") as number }), "it fired a minute early");
  assert(scheduleDue(active, { minutes: minutesOf("20:00") as number }), "it did not fire at the time he set");
  assert(scheduleDue(active, { minutes: minutesOf("20:29") as number }), "a tick twenty-nine minutes late missed the day");
  assert(!scheduleDue(active, { minutes: minutesOf("20:30") as number }), "a tick half an hour late sent a second order");
});

Deno.test("the time he types is read the way he types it, and nonsense is refused", () => {
  assert(minutesOf("20:00") === 20 * 60, "20:00 is not eight in the evening");
  assert(minutesOf("8:05 PM") === 20 * 60 + 5, "8:05 PM is not twenty-oh-five");
  assert(minutesOf("12:30 AM") === 30, "12:30 AM is not half past midnight");
  assert(normalizedTime("8:05 pm") === "20:05", "a typed time is not stored as a time");
  for (const bad of ["", "25:00", "20:61", "بكرة", "8"]) {
    let refused = false;
    try {
      normalizedTime(bad);
    } catch {
      refused = true;
    }
    assert(refused, `${JSON.stringify(bad)} was accepted as a time`);
  }
});

Deno.test("one occurrence is one key: two ticks in a minute are one order, tomorrow is another", () => {
  const active = schedule();
  const first = occurrenceKeyFor(active, "2026-12-13T20:03:11.000Z");
  const second = occurrenceKeyFor(active, "2026-12-13T20:03:59.000Z");
  const tomorrow = occurrenceKeyFor(active, "2026-12-14T20:01:00.000Z");
  assert(first === second, "two ticks in the same minute are two occurrences");
  assert(first !== tomorrow, "tomorrow's occurrence reuses today's key, so it would send nothing");
  assert(first.includes(active.id), "the occurrence key does not name the schedule");
});

Deno.test("the clock is read in the schedule's own zone, not the server's", () => {
  // 18:00 UTC is 20:00 in Cairo in December.
  const at = new Date("2026-12-13T18:00:00.000Z");
  assert(minutesInZone(at, "Africa/Cairo") === 20 * 60, `Cairo read ${minutesInZone(at, "Africa/Cairo")}`);
  assert(minutesInZone(at, "UTC") === 18 * 60, "UTC did not read as UTC");
});

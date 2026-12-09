import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { readReminderJob, reminderSentence } from "./reminder_delivery.ts";

const JOB = { id: "job-1", user_id: "user-1", payload: { user_id: "user-1", text: "أروح الدكتور", at: "2026-12-11T07:00:00.000Z" } };

Deno.test("a reminder becomes the sentence the person reads", () => {
  const delivery = readReminderJob(JOB, new Date("2026-12-11T07:00:02.000Z"));
  if (!delivery.ok) throw new Error("a valid reminder was refused");
  assertEquals(delivery.result.response, "تذكير: أروح الدكتور");
  assertEquals(delivery.result.delivered_at, "2026-12-11T07:00:02.000Z");
  assertEquals(reminderSentence("  أروح الدكتور  "), "تذكير: أروح الدكتور");
});

Deno.test("a reminder for another user is never delivered", () => {
  const delivery = readReminderJob({ ...JOB, user_id: "user-2" });
  assertEquals(delivery.ok, false);
  if (delivery.ok) throw new Error("unreachable");
  assertEquals(delivery.errorCode, "reminder_user_mismatch");
});

Deno.test("an empty reminder fails in the record instead of firing blank", () => {
  const delivery = readReminderJob({ ...JOB, payload: { ...JOB.payload, text: "   " } });
  assertEquals(delivery.ok, false);
  if (delivery.ok) throw new Error("unreachable");
  assertEquals(delivery.errorCode, "reminder_empty");
});

Deno.test("a reminder with no readable time fails in the record", () => {
  const delivery = readReminderJob({ ...JOB, payload: { ...JOB.payload, at: "بكرة الصبح" } });
  assertEquals(delivery.ok, false);
  if (delivery.ok) throw new Error("unreachable");
  assertEquals(delivery.errorCode, "reminder_bad_time");
});

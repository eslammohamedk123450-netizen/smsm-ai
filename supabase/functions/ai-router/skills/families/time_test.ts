import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { cairoWords, checkReminderTime, reminderJobInput, reminderTrouble, TIME_SKILLS } from "./time.ts";
import type { SkillContext } from "../types.ts";

const NOW = new Date("2026-12-10T00:00:00+02:00");
const remind = TIME_SKILLS.find((skill) => skill.id === "time.remind")!;

function fakeQueue(result: { id?: string; error?: { message: string; code?: string } }) {
  const inserts: Array<Record<string, unknown>> = [];
  const supabase = {
    from: () => ({
      insert: (row: Record<string, unknown>) => {
        inserts.push(row);
        return {
          select: () => ({
            single: async () => (result.error ? { data: null, error: result.error } : { data: { ...row, id: result.id ?? "job-1" }, error: null }),
          }),
        };
      },
    }),
  };
  return { supabase, inserts };
}

const ctxWith = (supabase: unknown, now = NOW) => ({ supabase, userId: "user-1", now: () => now }) as unknown as SkillContext;

Deno.test("a reminder time must be absolute, in the future, and within a year", () => {
  assertEquals(checkReminderTime("2026-12-11T09:00:00+02:00", NOW).ok, true);
  assertEquals(checkReminderTime("", NOW).ok, false);
  const noZone = checkReminderTime("2026-12-11T09:00:00", NOW);
  assertEquals(noZone.ok, false);
  if (noZone.ok) throw new Error("unreachable");
  assertEquals(noZone.reason, "unparseable");
  const past = checkReminderTime("2026-12-09T09:00:00+02:00", NOW);
  assertEquals(past.ok, false);
  if (past.ok) throw new Error("unreachable");
  assertEquals(past.reason, "past");
  const soon = checkReminderTime("2026-12-10T00:00:10+02:00", NOW);
  assertEquals(soon.ok, false);
  if (soon.ok) throw new Error("unreachable");
  assertEquals(soon.reason, "too_soon");
  const far = checkReminderTime("2028-01-01T09:00:00+02:00", NOW);
  assertEquals(far.ok, false);
  if (far.ok) throw new Error("unreachable");
  assertEquals(far.reason, "too_far");
});

Deno.test("the time he reads is Cairo time, whatever zone the server is in", () => {
  // 07:00Z in December is 09:00 in Cairo.
  const words = cairoWords(new Date("2026-12-11T07:00:00Z"));
  assertEquals(words.includes("٩") || words.includes("9"), true);
});

Deno.test("the reminder becomes a queue row at its own time, one per minute of text", () => {
  const at = new Date("2026-12-11T07:00:00Z");
  const input = reminderJobInput("user-1", "  أروح الدكتور ", at);
  assertEquals(input.jobType, "reminder");
  assertEquals(input.availableAt, "2026-12-11T07:00:00.000Z");
  assertEquals(input.payload.text, "أروح الدكتور");
  assertEquals(input.idempotencyKey, reminderJobInput("user-1", "أروح الدكتور", at).idempotencyKey);
  assertEquals(reminderJobInput("user-1", "حاجة تانية", at).idempotencyKey === input.idempotencyKey, false);
});

Deno.test("the skill says the reminder is set only after the queue took it", async () => {
  const queue = fakeQueue({ id: "job-7" });
  const result = await remind.run!({ text: "أروح الدكتور", at: "2026-12-11T07:00:00Z" }, ctxWith(queue.supabase));
  assertEquals(result.ok, true);
  assertEquals(queue.inserts.length, 1);
  assertEquals(queue.inserts[0].job_type, "reminder");
  assertEquals(result.text.includes("اتثبت"), true);
});

Deno.test("a queue that refuses the reminder is reported as not set", async () => {
  const queue = fakeQueue({ error: { message: "connection refused" } });
  const result = await remind.run!({ text: "أروح الدكتور", at: "2026-12-11T07:00:00Z" }, ctxWith(queue.supabase));
  assertEquals(result.ok, false);
  assertEquals(result.text.includes("ما اتثبتش"), true);
  assertEquals(result.text.includes("connection refused"), true);
});

Deno.test("a past time is refused before anything is queued", async () => {
  const queue = fakeQueue({ id: "job-8" });
  const result = await remind.run!({ text: "أروح الدكتور", at: "2026-12-09T07:00:00Z" }, ctxWith(queue.supabase));
  assertEquals(result.ok, false);
  assertEquals(queue.inserts.length, 0);
});

Deno.test("a reminder that did not arrive is described from its row, not from memory", () => {
  const failed = reminderTrouble({ id: "j", text: "أروح الدكتور", at: "2026-12-11T07:00:00Z", status: "failed", error: "reminder_empty" });
  assertEquals(failed.includes("ما اتبعتش"), true);
  // The person reads what happened, never the scheduler's own code for it.
  assertEquals(failed.includes("reminder_empty"), false);
  assertEquals(failed.includes("النص اللي طلبته كان فاضي"), true);
  const unknown = reminderTrouble({ id: "j", text: "أروح الدكتور", at: "2026-12-11T07:00:00Z", status: "failed", error: "weird_code" });
  assertEquals(unknown.includes("weird_code"), false);
  assertEquals(unknown.includes("حصلت مشكلة عندنا"), true);
  const waiting = reminderTrouble({ id: "j", text: "أروح الدكتور", at: "2026-12-11T07:00:00Z", status: "queued" });
  assertEquals(waiting.includes("لسه في الطابور"), true);
  const sent = reminderTrouble({ id: "j", text: "أروح الدكتور", at: "2026-12-11T07:00:00Z", status: "completed" });
  assertEquals(sent.includes("اتبعت"), true);
});

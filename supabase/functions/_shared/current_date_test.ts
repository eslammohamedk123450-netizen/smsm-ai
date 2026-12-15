import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { currentDateLine, DEFAULT_TURN_TIMEZONE, safeTimezone } from "./current_date.ts";

// 20:53 UTC on 15 December 2026 is 22:53 the same evening in Cairo.
const EVENING = new Date(Date.UTC(2026, 11, 15, 20, 53));

Deno.test("the line carries the real date, not one the model would invent", () => {
  const line = currentDateLine(EVENING, "Africa/Cairo");
  assert(line.includes("15 ديسمبر 2026"), line);
  assert(line.includes("15 December 2026"), line);
  assert(line.includes("2026-12-15"), line);
  assert(line.includes("22:53"), line);
  assert(line.includes("Africa/Cairo"), line);
  // The defect this exists for: a December 2026 turn searched "June 2025".
  assert(!line.includes("2025"), line);
});

Deno.test("the digits are latin, because a date in Arabic-Indic digits is not a searchable date", () => {
  const line = currentDateLine(EVENING, "Africa/Cairo");
  assert(/15/.test(line), line);
  assert(!/[٠-٩]/.test(line), `the line carries Arabic-Indic digits: ${line}`);
});

Deno.test("the date is the account's date, not UTC's", () => {
  // 22:30 UTC is already 00:30 on the 16th in Cairo, and still the 15th in London.
  const late = new Date(Date.UTC(2026, 11, 15, 22, 30));
  assert(currentDateLine(late, "Africa/Cairo").includes("2026-12-16"));
  assert(currentDateLine(late, "Europe/London").includes("2026-12-15"));
  assert(currentDateLine(late, "Asia/Tokyo").includes("2026-12-16"));
});

Deno.test("an unreadable zone falls back instead of failing the turn", () => {
  assertEquals(safeTimezone("Mars/Olympus_Mons"), DEFAULT_TURN_TIMEZONE);
  assertEquals(safeTimezone(""), DEFAULT_TURN_TIMEZONE);
  assertEquals(safeTimezone(null), DEFAULT_TURN_TIMEZONE);
  assertEquals(safeTimezone("Asia/Tokyo"), "Asia/Tokyo");
  const line = currentDateLine(EVENING, "Mars/Olympus_Mons");
  assert(line.includes("2026-12-15"), line);
});

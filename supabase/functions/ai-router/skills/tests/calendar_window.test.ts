// The window a calendar list request gets. «شوف الكالندر بتاعي بكرة» arrived as an empty input on
// 14 Dec (the planner named the tool and filled nothing) and the skill answered with a demand for
// ISO timestamps. Seven days from now answers the question he asked.
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { listWindow } from "../families/calendar.ts";

const NOON = new Date("2026-12-14T10:00:00Z");

Deno.test("calendar.list_events: no dates means from now to seven days, in his own zone", () => {
  const window = listWindow({}, NOON);
  assert(window !== null, "an empty input must still produce a window");
  const min = new Date(window!.timeMin);
  const max = new Date(window!.timeMax);
  assertEquals(max.getTime() - min.getTime(), 7 * 24 * 60 * 60 * 1000);
  assertEquals(window!.timeMin, "2026-12-14T12:00:00+02:00");
});

Deno.test("calendar.list_events: a window he gave is honoured exactly", () => {
  const window = listWindow({ time_min: "2026-12-15T00:00:00+02:00", time_max: "2026-12-16T00:00:00+02:00" }, NOON);
  assertEquals(window?.timeMin, "2026-12-15T00:00:00+02:00");
  assertEquals(window?.timeMax, "2026-12-16T00:00:00+02:00");
});

Deno.test("calendar.list_events: one end given fills the other, and an impossible window is refused", () => {
  const open = listWindow({ time_min: "2026-12-20T00:00:00+02:00" }, NOON);
  assert(open !== null);
  assert(new Date(open!.timeMax).getTime() > new Date(open!.timeMin).getTime());
  const inverted = listWindow({ time_min: "2026-12-20T00:00:00+02:00", time_max: "2026-12-19T00:00:00+02:00" }, NOON);
  assertEquals(inverted, null);
});

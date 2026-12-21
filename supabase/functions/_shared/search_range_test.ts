import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { searchTimeRange } from "./search_range.ts";

const ALLOWED = new Set(["day", "week", "month"]);

Deno.test("a price question runs with no time window, whatever the planner asked for", () => {
  assertEquals(searchTimeRange("week", { priceQuestion: true, allowed: ALLOWED }), null);
  assertEquals(searchTimeRange("day", { priceQuestion: true, allowed: ALLOWED }), null);
});

Deno.test("a news question keeps its window", () => {
  assertEquals(searchTimeRange("week", { priceQuestion: false, allowed: ALLOWED }), "week");
  assertEquals(searchTimeRange("day", { priceQuestion: false, allowed: ALLOWED }), "day");
});

Deno.test("a window the provider does not take is dropped, not passed through", () => {
  assertEquals(searchTimeRange("year", { priceQuestion: false, allowed: ALLOWED }), null);
  assertEquals(searchTimeRange(undefined, { priceQuestion: false, allowed: ALLOWED }), null);
});

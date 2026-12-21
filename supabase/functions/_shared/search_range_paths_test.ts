import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { searchTimeRange } from "./search_range.ts";
import { directLoopTools } from "./direct_loop_tools.ts";

// The rule has to hold on both paths that search. Measured 21 Dec: the fix landed in the router only, and
// the direct loop went on sending the week the model asked for - so the same price question still came
// back with instagram and foreign shops from the other door. A test that checks one path and claims to
// guard the question is half a test.

const ALLOWED = new Set(["day", "week", "month"]);

Deno.test("the router path: a price question drops the window, a news question keeps it", () => {
  assertEquals(searchTimeRange("week", { priceQuestion: true, allowed: ALLOWED }), null);
  assertEquals(searchTimeRange("week", { priceQuestion: false, allowed: ALLOWED }), "week");
});

Deno.test("the direct loop: the same question arrives at the provider with no window", async () => {
  const seen: Array<string | null> = [];
  const tools = directLoopTools({
    supabaseUrl: "https://example.invalid",
    serviceRoleKey: "k",
    client: {} as never,
    today: "2026-12-21",
    priceQuestion: true,
    searchKey: async () => "key",
    fetchImpl: (async (input: RequestInfo | URL) => {
      const body = JSON.parse(String((input as Request).body ?? "{}"));
      seen.push(body.time_range ?? null);
      return new Response(JSON.stringify({ results: [], answer: null }), { status: 200, headers: { "content-type": "application/json" } });
    }) as never,
  } as never);
  const search = tools.find((tool) => tool.name === "web.search");
  assertEquals(Boolean(search), true, "the direct loop has no web.search");
  await search!.run({ query: "سعر آيفون 17 برو 256 جيجا مصر", topic: "general", time_range: "week" }, { userId: "u" } as never);
  assertEquals(seen.length > 0, true, "the search never reached the provider");
  assertEquals(seen.every((range) => range === null || range === undefined), true, `a window reached the provider: ${JSON.stringify(seen)}`);
});

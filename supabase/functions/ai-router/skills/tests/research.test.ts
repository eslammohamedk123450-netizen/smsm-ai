// Research family. The only honest thing to prove without a search key is that the skill refuses
// instead of answering from the model's memory and calling it research.
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runSkill } from "../runner.ts";
import { stubCtx } from "./_stub.ts";

Deno.test("research.deep_search: an empty query is refused", async () => {
  const { ctx } = stubCtx();
  const result = await runSkill("research.deep_search", { query: "  " }, ctx);
  assertEquals(result.ok, false);
  assertEquals(result.refused, "no_query");
});

Deno.test("research.deep_search: without a search key it refuses and says no sources were invented", async () => {
  const hadKey = Deno.env.get("TAVILY_API_KEY");
  Deno.env.delete("TAVILY_API_KEY");
  try {
    const { ctx, capture } = stubCtx();
    const result = await runSkill("research.deep_search", { query: "أسعار الذهب اليوم في مصر" }, ctx);
    assertEquals(result.ok, false);
    assertEquals(result.refused, "search_unavailable");
    assertEquals(capture.calls, 0, "the model answered a research question with no sources");
  } finally {
    if (hadKey !== undefined) Deno.env.set("TAVILY_API_KEY", hadKey);
  }
});

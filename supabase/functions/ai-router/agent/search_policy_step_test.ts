import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { applyPolicyToSearchRows, nextSearchRefused } from "./search_policy_step.ts";

// The behaviour, not the call site: the planner's own search runs through the source policy, and the
// row it writes names the path. Reverting the policy to the old condition fails these.

Deno.test("the planner's search drops a foreign page and keeps the Egyptian one, in the policy's order", () => {
  const step = applyPolicyToSearchRows([
    { url: "https://www.chotot.com/mua-ban/dien-thoai", title: "iPhone", content: "65,500 جنيه" },
    { url: "https://www.youm7.com/story/1", title: "سعر الحديد", published_date: "2026-12-20" },
  ], "price");
  assertEquals(step.kept.map((row) => row.url), ["https://www.youm7.com/story/1"], "the foreign price page survived");
  assertEquals(step.refusedEveryRow, false);
  assertEquals(step.reason.includes("path=planner"), true, "the row does not name the path it came from");
  assertEquals(step.reason.includes("kept=1"), true);
});

Deno.test("a search whose every page is refused is refused, not passed on", () => {
  const step = applyPolicyToSearchRows([
    { url: "https://www.chotot.com/a", content: "65,500 جنيه" },
    { url: "https://www.instagram.com/p/x", content: "" },
  ], "price");
  assertEquals(step.kept.length, 0, "a refused page reached the model");
  assertEquals(step.refusedEveryRow, true, "the turn cannot tell that every row was refused");
});

Deno.test("a local question keeps the foreign page and ranks the Egyptian one first", () => {
  const step = applyPolicyToSearchRows([
    { url: "https://www.bbc.com/news/world-1", published_date: "2026-12-20" },
    { url: "https://www.youm7.com/story/2", published_date: "2026-12-20" },
  ], "local");
  assertEquals(step.kept.length, 2, "a foreign page was refused on a local question");
  assertEquals(step.kept[0].url, "https://www.youm7.com/story/2", "the Egyptian page does not read first");
});

Deno.test("a sentence about the search goes when another tool succeeds", () => {
  // Measured 21 Dec: the flag stayed up after a connector answered, so «البحث رجع صفحات مش موثوقة»
  // sat on top of a good answer built from something else. The reason had passed; the line had not.
  let refused = nextSearchRefused(false, { kind: "search", refusedEveryRow: true });
  assertEquals(refused, true, "a search that refused every page does not raise the reason");
  refused = nextSearchRefused(refused, { kind: "other_tool_succeeded" });
  assertEquals(refused, false, "the line survived a tool that worked");
  // A tool that failed reports no event, so there is nothing to clear: the reason is still standing.
  // The caller only reports success, which is why this reducer has no ok flag to get wrong.
  assertEquals(nextSearchRefused(true, { kind: "search", refusedEveryRow: true }), true);
  // A later search that keeps a row clears it too.
  assertEquals(nextSearchRefused(true, { kind: "search", refusedEveryRow: false }), false);
});

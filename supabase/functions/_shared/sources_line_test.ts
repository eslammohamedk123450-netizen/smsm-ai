// supabase/functions/_shared/sources_line_test.ts
import { assertEquals, assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { searchRowsFrom, sourcesLine } from "./sources_line.ts";

const searchResult = JSON.stringify({
  ok: true,
  data: {
    results: [
      { title: "سعر الحديد اليوم", url: "https://www.masrawy.com/prices/steel", content: "سعر الطن ٤٥٠٠٠ جنيه", published_date: "2026-12-15" },
      { title: "بلا رابط", url: "", content: "لا شيء" },
      { title: "post", url: "https://x.com/someone/status/1", content: "كلام" },
    ],
  },
});

Deno.test("the rows carry the url and the date, and a row with no url is not a row", () => {
  const rows = searchRowsFrom([{ tool: "web.search", result: searchResult }]);
  assertEquals(rows.length, 2, "a row with no url became a row");
  const steel = rows.find((row) => row.url.includes("masrawy"));
  assert(steel, "the dated row is missing");
  assertEquals(steel!.published, "2026-12-15");
});

Deno.test("a turn that did not search contributes nothing", () => {
  assertEquals(searchRowsFrom([]).length, 0);
  assertEquals(searchRowsFrom([{ tool: "task.create", result: JSON.stringify({ ok: true }) }]).length, 0);
  assertEquals(searchRowsFrom([{ tool: "web.search", result: "not json" }]).length, 0);
});

Deno.test("the same url twice is one line, and the row that carries a date wins", () => {
  // The price block hands its rows to this same function now, so a page that arrived from both the search
  // and the price block is reachable. Two identical lines read as two sources, and the line is what a person
  // checks the answer against.
  const line = sourcesLine([
    { url: "https://www.youm7.com/story/1", title: "سعر الدولار", published: "" },
    { url: "https://www.youm7.com/story/1", title: "سعر الدولار اليوم", published: "2026-12-16" },
    { url: "https://www.masrawy.com/story/2", title: "أسعار الدولار", published: "2026-12-16" },
  ]) ?? "";
  assertEquals(line.split("\n").length, 3, line); // "المصادر:" plus two rows
  assertEquals(line.split("youm7.com").length - 1, 1, line);
  assert(line.includes("(2026-12-16)"), line);
  // A dated row is not downgraded by an undated duplicate that arrives after it.
  const ordered = sourcesLine([
    { url: "https://www.youm7.com/story/1", title: "سعر الدولار", published: "2026-12-16" },
    { url: "https://www.youm7.com/story/1", title: "سعر الدولار", published: "" },
  ]) ?? "";
  assert(ordered.includes("(2026-12-16)"), ordered);
});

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

Deno.test("only the rows the answer used are listed", () => {
  // v552: five search results, one of them carried the price, and all five were printed - a page from
  // 2024 under a question about today's price. The list contradicted an answer that was honest.
  const rows = [
    { url: "https://www.cbe.org.eg/rates", title: "البنك المركزي", published: "2026-12-17" },
    { url: "https://example.com/2024/story", title: "قديم", published: "2024-01-01" },
    { url: "https://example.com/a", title: "أ", published: "" },
    { url: "https://example.com/b", title: "ب", published: "" },
    { url: "https://example.com/c", title: "ج", published: "" },
  ];
  const answer = "سعر الدولار النهاردة 53.80 جنيه (https://www.cbe.org.eg/rates).";
  const line = sourcesLine(rows, { answer });
  assert(line !== null, "the used row is not on the line");
  const items = line!.split("\n").filter((entry) => entry.startsWith("- "));
  assertEquals(items.length, 1, `the line lists ${items.length} rows: ${line}`);
  assert(line!.includes("cbe.org.eg"), line!);
  assertEquals(line!.includes("2024"), false, line!);
});

Deno.test("an answer that cites nothing gets no sources line", () => {
  const rows = [{ url: "https://example.com/x", title: "x", published: "2025-10-09" }];
  assertEquals(sourcesLine(rows, { answer: "السعر مش ظاهر في المصادر اللي فتحتها." }), null);
});

Deno.test("without an answer, every row is still listed", () => {
  const rows = [
    { url: "https://example.com/x", title: "x", published: "" },
    { url: "https://example.com/y", title: "y", published: "" },
  ];
  const line = sourcesLine(rows);
  assertEquals(line!.split("\n").filter((entry) => entry.startsWith("- ")).length, 2);
});

Deno.test("a source that is not Egyptian says so beside its link", () => {
  const rows = [
    { url: "https://www.youm7.com/story/1", title: "تجديد الرخصة", published: "2026-12-18" },
    { url: "https://www.gov.uk/renew-licence", title: "Renew a licence", published: "2026-12-18" },
  ];
  const line = sourcesLine(rows) ?? "";
  const foreignLine = line.split("\n").find((row) => row.includes("gov.uk")) ?? "";
  const egyptianLine = line.split("\n").find((row) => row.includes("youm7")) ?? "";
  assertEquals(foreignLine.includes("مصدر مش مصري"), true, "a foreign source is not marked");
  assertEquals(egyptianLine.includes("مصدر مش مصري"), false, "an Egyptian source was marked foreign");
});

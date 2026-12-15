import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildEvidenceDigest, DIGEST_ROWS, FULL_EXCERPT_ROWS } from "./evidence_digest.ts";

const BODY = "وشملت الهجمات برمجيات وتطبيقات تنتحل أسماء أدوات مشهورة، بحسب تقرير الشركة. وقالت الشركة إن حلولها الأمنية تصدت لجميع الهجمات المذكورة. وأظهرت البيانات ارتفاع الحالات بنسبة 15%.";

const entry = (rows: Array<{ title: string; date?: string | null; content?: string }>) => ({
  tool: "web.search",
  result: JSON.stringify({
    status: "executed",
    data: {
      answer: "",
      results: rows.map((row, index) => ({
        title: row.title,
        url: `https://example${index}.com/a`,
        content: row.content ?? BODY,
        published_date: row.date === undefined ? "2026-12-09" : row.date,
      })),
    },
  }),
});

const rowsOf = (digest: string): string[] => digest.split("\n");

Deno.test("the rows keep the provider's order, and the first three carry the full excerpt", () => {
  const digest = buildEvidenceDigest([entry([
    { title: "الأول" }, { title: "الثاني" }, { title: "الثالث" }, { title: "الرابع" },
  ])]);
  const rows = rowsOf(digest);
  assertEquals(rows.length, 4);
  for (const [index, headline] of ["الأول", "الثاني", "الثالث", "الرابع"].entries()) {
    if (!rows[index].includes(headline)) throw new Error(`row ${index} must be ${headline}, got: ${rows[index].slice(0, 60)}`);
  }
  const full = rows.slice(0, FULL_EXCERPT_ROWS).every((row) => row.includes("وأظهرت البيانات"));
  assertEquals(full, true, "the first three rows carry the source's later sentences too");
  assertEquals(rows[3].includes("وأظهرت البيانات"), false, "the fourth row is one sentence only");
  assertEquals(rows[3].includes("وقالت الشركة"), false, "the fourth row is one sentence only");
});

Deno.test("a row is not re-sorted by date: the provider's ranking decides, not the clock", () => {
  // The second item is the newest; the provider ranked it second, so it stays second.
  const digest = buildEvidenceDigest([entry([
    { title: "قديم", date: "2026-12-01" }, { title: "جديد", date: "2026-12-09" },
  ])]);
  const rows = rowsOf(digest);
  if (!rows[0].includes("قديم")) throw new Error(`the provider's first row must stay first, got: ${rows[0].slice(0, 50)}`);
  if (!rows[1].includes("جديد")) throw new Error("the newest row must not be hoisted above the provider's first");
});

Deno.test("an undated source never crowds out a dated one, and it says undated", () => {
  const digest = buildEvidenceDigest([entry([
    { title: "بلا تاريخ", date: null }, { title: "بتاريخ", date: "2026-12-09" },
  ])]);
  const rows = rowsOf(digest);
  assertEquals(rows[0].startsWith("2026-12-09"), true);
  assertEquals(rows[1].startsWith("undated"), true);
});

Deno.test("the provider's own summary comes last, and never counts as a source row", () => {
  const withAnswer = {
    tool: "web.search",
    result: JSON.stringify({ status: "executed", data: { answer: "ملخص المزود", results: [{ title: "خبر", url: "https://example.com/a", content: BODY, published_date: "2026-12-09" }] } }),
  };
  const rows = rowsOf(buildEvidenceDigest([withAnswer]));
  assertEquals(rows[0].includes("خبر"), true);
  assertEquals(rows[rows.length - 1].includes("web.search answer"), true);
});

Deno.test("nothing usable is said out loud instead of an empty block", () => {
  const empty = { tool: "web.search", result: JSON.stringify({ status: "executed", data: { answer: "", results: [] } }) };
  assertEquals(buildEvidenceDigest([empty]).startsWith("NO USABLE SOURCE"), true);
});

Deno.test("the block stops at six rows", () => {
  const digest = buildEvidenceDigest([entry(Array.from({ length: 10 }, (_, index) => ({ title: `خبر ${index}` })))]);
  assertEquals(rowsOf(digest).length, DIGEST_ROWS);
});

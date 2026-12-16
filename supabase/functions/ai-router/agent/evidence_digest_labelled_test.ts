import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildEvidenceDigest, labelledRows } from "./evidence_digest.ts";

// The router's door, held to the same rules as the direct loop's, and to the one rule the empty brackets
// taught: a source line either carries a page a person can open or it does not exist.
//
// Measured on site-chat v53, 16 Dec: three prices, each followed by an empty pair of brackets exactly where
// the price block puts a url, and no recorded prompt anywhere to say whether the url was there and lost or
// never there at all (`ai_model_attempt_logs.request_text` is NULL). A block that cannot render an empty
// url slot cannot produce that sentence again, whatever the truth of that hop was.

const BODY = "وشملت الهجمات برمجيات وتطبيقات تنتحل أسماء أدوات مشهورة، بحسب تقرير الشركة. وقالت الشركة إن حلولها الأمنية تصدت لجميع الهجمات المذكورة.";

function entry(rows: Array<{ title: string; url?: string | null; date?: string | null; content?: string }>, extra: Record<string, unknown> = {}) {
  return {
    tool: "web.search",
    result: JSON.stringify({
      status: "executed",
      data: {
        answer: "",
        ...extra,
        results: rows.map((row, index) => ({
          title: row.title,
          url: row.url === undefined ? `https://example${index}.com/a` : row.url,
          content: row.content ?? BODY,
          published_date: row.date === undefined ? "2026-12-09" : row.date,
        })),
      },
    }),
  };
}

Deno.test("a row with no url is not a source and is not rendered", () => {
  const digest = buildEvidenceDigest([entry([
    { title: "بلا رابط", url: "" },
    { title: "برابط", url: "https://www.youm7.com/story/1" },
  ])]);
  assertEquals(digest.includes("بلا رابط"), false);
  assertEquals(digest.includes("https://www.youm7.com/story/1"), true);
  // And the rows the sources line is written from carry the same guarantee.
  const rows = labelledRows([entry([{ title: "بلا رابط", url: "" }])]);
  assertEquals(rows.length, 0);
});

Deno.test("rows are labelled by kind and ordered by what a person accepts", () => {
  const digest = buildEvidenceDigest([entry([
    { title: "بوست", url: "https://www.facebook.com/x/posts/1" },
    { title: "خبر", url: "https://www.youm7.com/story/2" },
    { title: "بيان", url: "https://www.capmas.gov.eg/x" },
  ])]);
  const lines = digest.split("\n").filter((line) => line.includes("https://"));
  assertEquals(lines.length, 3);
  assertEquals(lines[0].includes("[رسمي]"), true);
  assertEquals(lines[1].includes("[خبر]"), true);
  assertEquals(lines[2].includes("[بوست سوشيال]"), true);
});

Deno.test("the sources line's rows carry a url and a label, never an empty slot", () => {
  const rows = labelledRows([entry([
    { title: "خبر", url: "https://www.youm7.com/story/3", date: "2026-12-15" },
    { title: "من غير تاريخ", url: "https://www.youm7.com/story/4", date: null },
  ])]);
  assertEquals(rows.length, 2);
  for (const row of rows) {
    assertEquals(row.url.length > 0, true);
    assertEquals(row.outlet.length > 0, true);
    assertEquals(row.label, "خبر");
  }
  assertEquals(rows[0].date, "2026-12-15");
  assertEquals(rows[1].date, "");
});

Deno.test("the date sentence appears only when the search asked for a day window", () => {
  const rows = [{ title: "خبر", url: "https://www.youm7.com/story/5", date: "2026-12-14" }];
  const day = buildEvidenceDigest([entry(rows, { window_days: 1 })], { now: new Date("2026-12-16T09:00:00Z") });
  assertEquals(day.includes("مش النهاردة"), true, day);
  const open = buildEvidenceDigest([entry(rows, { window_days: null })], { now: new Date("2026-12-16T09:00:00Z") });
  assertEquals(open.includes("مش النهاردة"), false, open);
});

Deno.test("an events notice is labelled as one on this door too", () => {
  const digest = buildEvidenceDigest([entry([
    { title: "ندوة عن الذكاء الاصطناعي", url: "https://www.elbalad.news/1" },
  ])]);
  assertEquals(digest.includes("[إعلان فعالية، مش خبر]"), true, digest);
});

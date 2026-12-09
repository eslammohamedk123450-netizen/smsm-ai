import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { collectSourceDates, extractSourceDate, newestEvidenceDateFromEvidence } from "./source_dates.ts";

const evidence = (rows: Array<Record<string, unknown>>, answer?: string) => [{
  result: JSON.stringify({ status: "executed", data: { results: rows, ...(answer ? { answer } : {}) } }),
}];

Deno.test("a bare numeric date is read day-first and flagged as unclear", () => {
  assertEquals(collectSourceDates("الأسعار لتاريخ: 01/12/2026"), [{ date: "2026-12-01", clear: false }]);
  assertEquals(extractSourceDate("08/12/2026"), "2026-12-08");
  assertEquals(extractSourceDate("8.12.2026"), "2026-12-08");
});

Deno.test("a numeric date never outranks a clear one, even when it looks newer", () => {
  const found = newestEvidenceDateFromEvidence(evidence([
    { title: "صفحة قديمة", content: "نشر في 01/12/2026", published_date: null },
    { title: "تقرير", content: "نشر في 08 ديسمبر 2026", published_date: null },
  ]));
  assertEquals(found, { date: "2026-12-08", clear: true });
});

Deno.test("an ISO date is clear and wins on recency", () => {
  const found = newestEvidenceDateFromEvidence(evidence([
    { title: "a", content: "seen 2026-11-30", published_date: null },
    { title: "b", content: "seen 2026-12-07", published_date: null },
  ]));
  assertEquals(found, { date: "2026-12-07", clear: true });
});

Deno.test("a provider published_date is clear", () => {
  const found = newestEvidenceDateFromEvidence(evidence([
    { title: "x", content: "no date in the text", published_date: "2026-12-07T02:08:00Z" },
  ]));
  assertEquals(found, { date: "2026-12-07", clear: true });
});

Deno.test("month-name dates are read in both English orders and in Arabic", () => {
  assertEquals(extractSourceDate("rates dated 08 Dec 2026"), "2026-12-08");
  assertEquals(extractSourceDate("rates dated December 8, 2026"), "2026-12-08");
  assertEquals(extractSourceDate("الأسعار لتاريخ 8 ديسمبر 2026"), "2026-12-08");
  assertEquals(extractSourceDate("8 ديسمبر 2026"), "2026-12-08");
});

Deno.test("Arabic-Indic digits read as dates too", () => {
  assertEquals(extractSourceDate("الأسعار لتاريخ: ٠٨/١٢/٢٠٢٦"), "2026-12-08");
  assertEquals(extractSourceDate("٨ ديسمبر ٢٠٢٦"), "2026-12-08");
});

Deno.test("evidence with no date at all yields nothing, so no clause is appended", () => {
  assertEquals(extractSourceDate("سعر الدولار في البنوك المصرية"), "");
  assertEquals(newestEvidenceDateFromEvidence(evidence([{ title: "x", content: "no dates here", published_date: null }])), null);
  assertEquals(newestEvidenceDateFromEvidence([]), null);
});

Deno.test("the provider's own answer counts as evidence text", () => {
  const found = newestEvidenceDateFromEvidence(evidence([], "According to the CBE rates dated 08/12/2026, the dollar is 53.94"));
  assertEquals(found, { date: "2026-12-08", clear: false });
});

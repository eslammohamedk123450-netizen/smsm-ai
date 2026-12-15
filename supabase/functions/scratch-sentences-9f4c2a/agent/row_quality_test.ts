// supabase/functions/ai-router/agent/row_quality_test.ts
//
// The row that started this: an XE page titled "1 USD إلى USD" with "1.00 USD = 1.00 USD" in its text.
// It carries no rate for anything, and the draft copied its shape.

import { dropSelfConversions, isSelfConversionRow } from "./row_quality.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

Deno.test("a currency compared with itself is not a usable row", () => {
  check(isSelfConversionRow({ title: "1 USD إلى USD", content: "" }), "the XE title survived");
  check(isSelfConversionRow({ title: "XE Currency Converter", content: "1.00 USD = 1.00 USD" }), "the self-conversion body survived");
  check(isSelfConversionRow({ title: "تحويل العملات", content: "دولار إلى دولار" }), "the arabic self-conversion survived");
  check(isSelfConversionRow({ title: "USD to USD exchange rate", content: "" }), "the english pair survived");
});

Deno.test("a real rate row is kept", () => {
  check(!isSelfConversionRow({ title: "1 USD to EGP", content: "1.00 USD = 54.03 EGP" }), "a real pair was dropped");
  check(!isSelfConversionRow({ title: "أسعار الصرف", content: "الدولار 54.05 جنيه، اليورو 58.20 جنيه" }), "a bank table was dropped");
  check(!isSelfConversionRow({ title: "سعر الدولار", content: "استقر عند 54.05 جنيه" }), "a plain rate row was dropped");
});

Deno.test("the rows are filtered and the count is reported, not guessed", () => {
  const rows = [
    { title: "1 USD إلى USD", content: "1.00 USD = 1.00 USD" },
    { title: "بنك فيصل الإسلامي", content: "دولار امريكي 54.0500 54.1500" },
    { title: "USD to USD", content: "" },
  ];
  const kept = dropSelfConversions(rows);
  check(kept.rows.length === 1, `expected one row to survive, got ${kept.rows.length}`);
  check(kept.dropped === 2, `expected two dropped, got ${kept.dropped}`);
  check(kept.rows[0].title === "بنك فيصل الإسلامي", `the wrong row survived: ${kept.rows[0].title}`);
});

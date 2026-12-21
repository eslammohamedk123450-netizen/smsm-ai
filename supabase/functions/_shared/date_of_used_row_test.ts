// The clause names the date of the row the answer actually used - and both sides read as numbers.
//
// Measured 21 Dec, T5 on v671: the reply carried «88,000 جنيه من fawsil.com بتاريخ ٣ ديسمبر» and
// «87.777 جنيه من egypttelegraph.com بتاريخ ٢ فبراير», and the clause under it said the newest source was
// 2 February. The matching was text against text: the row wrote «88,000», the reply's number was read as
// «88000», the two never matched, and the one row that did match was served as "the newest source".
// A row that drops out of the match does not shift the date by a day; it names the wrong source.

import { assertEquals } from "jsr:@std/assert@1";
import { dateOfUsedRow } from "./freshness.ts";

const row = (text: string, date: string) => ({ text, date, clear: true });

Deno.test("two sources with two dates: the clause names the newest of the rows the answer used", () => {
  const content = "الرقمين مختلفين: 88,000 جنيه من fawsil.com بتاريخ ٣ ديسمبر، و87.777 جنيه من egypttelegraph.com بتاريخ ٢ فبراير.";
  const used = dateOfUsedRow(content, [
    row("سعر آيفون 17 في مصر: 88,000 جنيه", "2026-12-03"),
    row("انخفاض أسعار آيفون: 87.777 جنيه", "2026-02-02"),
  ]);
  assertEquals(used?.date, "2026-12-03");
});

Deno.test("a figure written with Arabic-Indic digits still finds its row", () => {
  const content = "السعر ٨٨٬٠٠٠ جنيه.";
  const used = dateOfUsedRow(content, [row("السعر 88,000 جنيه", "2026-12-03")]);
  assertEquals(used?.date, "2026-12-03");
});

Deno.test("no row shares a figure with the answer: no date, so no clause", () => {
  const used = dateOfUsedRow("السعر 99,500 جنيه.", [row("سعر 88,000 جنيه", "2026-12-03")]);
  assertEquals(used, null);
});

Deno.test("one matching row is named, whatever the other rows say", () => {
  const used = dateOfUsedRow("السعر 87.777 جنيه.", [
    row("سعر 88,000 جنيه", "2026-12-03"),
    row("سعر 87.777 جنيه", "2026-02-02"),
  ]);
  assertEquals(used?.date, "2026-02-02");
});

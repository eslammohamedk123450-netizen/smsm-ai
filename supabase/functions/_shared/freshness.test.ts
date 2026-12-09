import { buildFreshnessInstruction, daysBetween } from "./freshness.ts";

const TODAY = "2026-12-09";

Deno.test("a week-old source forces the date into the sentence and forbids calling it today's", () => {
  const text = buildFreshnessInstruction({ date: "2026-12-01", clear: true }, TODAY);
  if (!text.includes("2026-12-01")) throw new Error("the evidence date must appear in the instruction");
  if (!text.includes("8 days before today")) throw new Error("the age must be stated");
  if (!text.includes("Do not describe the figure as today's")) throw new Error("must forbid today's wording");
  if (!text.includes("could not confirm today's figure")) throw new Error("must allow an honest admission");
});

Deno.test("today's source adds no caveat", () => {
  const text = buildFreshnessInstruction({ date: TODAY, clear: true }, TODAY);
  if (!text.includes("state the figure as today's")) throw new Error("today's figure may be called today's");
  if (text.includes("Do not describe the figure as today's")) throw new Error("no caveat belongs on fresh evidence");
  if (text.includes("could not confirm")) throw new Error("no refusal belongs on fresh evidence");
});

Deno.test("a numeric date carries its ambiguity into the instruction", () => {
  const text = buildFreshnessInstruction({ date: "2026-12-01", clear: false }, TODAY);
  if (!text.includes("could read as month/day")) throw new Error("numeric dates must be flagged as ambiguous");
});

Deno.test("undated evidence is not presented as today's", () => {
  const text = buildFreshnessInstruction(null, TODAY);
  if (!text.includes("did not state a date")) throw new Error("must say the sources are undated");
  if (!text.includes("Do not present any figure as today's")) throw new Error("must forbid today's wording");
});

Deno.test("one day old is singular and counts correctly across a month boundary", () => {
  if (daysBetween("2026-12-08", TODAY) !== 1) throw new Error("8 Dec to 9 Dec is one day");
  if (daysBetween("2026-11-30", TODAY) !== 9) throw new Error("30 Nov to 9 Dec is nine days");
  if (!buildFreshnessInstruction({ date: "2026-12-08", clear: true }, TODAY).includes("1 day before today")) throw new Error("singular day");
});

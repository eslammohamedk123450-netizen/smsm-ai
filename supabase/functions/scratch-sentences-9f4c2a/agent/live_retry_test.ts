// supabase/functions/ai-router/agent/live_retry_test.ts
//
// The live run that named this: «سعر الدولار النهارده في مصر؟» answered with 9 December's rate and
// "no data up to 10 December". The pile carried a today-dated video with no number in it and a bank
// page with the rate dated yesterday, and the turn used the video's date to decide it already had
// today's evidence. A figure from a row about something else, or a row with no figure in it, is not
// the answer.
//
// The retry that used to be planned here is gone with the search decision: a turn may search twice,
// and the second query is the model's. What is left, and what these tests pin, is the row reading the
// answer still needs: which row names the subject, which date the answer may state as its own, and
// which date is only the pile's.

import { liveFactNewestEvidence, newestFigureDate, newestSubjectFigure } from "./live_retry.ts";
import { newestEvidenceDateFromEvidence } from "../../_shared/source_dates.ts";

const REQUEST = "سعر الدولار النهارده في مصر؟";
const TODAY = "2026-12-10";
const YESTERDAY = { date: "2026-12-09", clear: true };
const NOW = { date: TODAY, clear: true };

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}




Deno.test("a today-dated row with no figure in it does not date a figure question", () => {
  // The live shape, verbatim from the run: a bank page quoting 54.01 / 54.11 with its own date in the
  // text, and a today-dated YouTube video about GNSS processing that carries no figure at all.
  const rows = [
    {
      title: "تحويل العملات وأسعار الصرف - بنك فيصل الإسلامي",
      url: "https://www.faisalbank.com.eg/ar/CurrencyCalculator",
      published_date: null,
      content: "تحويل USD دولار امريكي البيع الشراء 54.01 54.11 أسعار الصرف اخر تحديث في 2026-12-09.",
    },
    {
      title: "تصحيح ومعالجة أرصاد GNSS الاستاتيكية باستخدام Leica Infinity",
      url: "https://www.youtube.com/watch?v=n8gDhe6jN18",
      published_date: "2026-12-10",
      content: "Static GNSS Data Processing.",
    },
  ];
  const entries = [{ tool: "web.search", result: JSON.stringify({ data: { results: rows } }) }];

  // The pile's newest date is today's, from the video. That is what the turn used to believe.
  const pile = newestEvidenceDateFromEvidence(entries);
  check(pile?.date === "2026-12-10", `expected the pile to say today, got ${pile?.date}`);

  // The figure's own date is the bank page's, and that is what the turn must reason about.
  const figure = newestFigureDate(entries);
  check(figure?.date === "2026-12-09", `expected the figure's date, got ${figure?.date}`);
  check(liveFactNewestEvidence(entries, REQUEST)?.date === "2026-12-09", "a figure question was dated by a row with no figure");
});




Deno.test("the answer's own row dates it, not the newest page in the pile", async () => {
  const { answerFreshnessDate } = await import("./live_retry.ts");
  const answer = "سعر الدولار النهاردة (١٠ ديسمبر ٢٠٢٦) حوالي 55.8791 جنيه.";
  // The pile holds the XE row that carries the figure, dated 31 October 2026, and a today-dated page
  // about the dollar that carries some other number. The live turn shipped "today" because the second
  // one won.
  const datedRows = [
    { text: "xe.com 1.00 USD = 55.8791 EGP 31 October 2026", date: "2026-10-31", clear: true },
    { text: "أحدث أخبار الدولار 54.03 جنيه 2026-12-10", date: "2026-12-10", clear: true },
  ];
  const picked = answerFreshnessDate(answer, datedRows, { date: "2026-12-10", clear: true });
  if (!picked || picked.date !== "2026-10-31") throw new Error(`the today-dated page still won: ${picked?.date}`);
  // An answer whose figures match no row at all keeps the pile's newest date as its fallback.
  const fallback = answerFreshnessDate("مفيش رقم هنا", datedRows, { date: "2026-12-10", clear: true });
  if (!fallback || fallback.date !== "2026-12-10") throw new Error(`the fallback changed: ${fallback?.date}`);
});

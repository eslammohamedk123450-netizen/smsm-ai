// supabase/functions/ai-router/agent/live_retry_test.ts
//
// The live run that named this: «سعر الدولار النهارده في مصر؟» answered with 9 December's rate and
// "no data up to 10 December". A search that comes back without the figure is the first attempt, not
// the end of the turn. The same run also holds the other half: the pile carried a today-dated video
// with no number in it and a bank page with the rate dated yesterday, and the turn used the video's
// date to decide it already had today's evidence. A figure from a row about something else, or a row
// with no figure in it, is not the answer.

import {
  asksForFigure,
  liveFactFigureDate,
  liveFactNewestEvidence,
  liveFactRetry,
  newestFigureDate,
  newestSubjectFigure,
} from "./live_retry.ts";
import { newestEvidenceDateFromEvidence } from "../../_shared/source_dates.ts";
import { runAgentLoop, type AgentDecision, type AgentTool } from "./orchestrator.ts";
import { getRegisteredTool, validateToolInput } from "./tool_registry.ts";

const REQUEST = "سعر الدولار النهارده في مصر؟";
const TODAY = "2026-12-10";
const YESTERDAY = { date: "2026-12-09", clear: true };
const NOW = { date: TODAY, clear: true };

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

Deno.test("a search that came back without the figure is asked again, aimed at today", () => {
  // What triggers the extra search is that the figure is not there, not that a page is old: a figure
  // dated yesterday is a figure, and asking twice more for a fresher copy of something in hand is a
  // cost with no promise of a better answer.
  const first = liveFactRetry({ request: REQUEST, today: TODAY, newest: null, attempts: 0, searched: true });
  check(first !== null, "a search with no figure in it ended the turn");
  check(first!.attempt === 1, `expected the first extra attempt, got ${first!.attempt}`);
  check(first!.query.includes(TODAY), `the query must carry today's date, got: ${first!.query}`);
  check(first!.timeRange === "day", `the query must ask for the day, got: ${first!.timeRange}`);
  check(!/[؟?]/u.test(first!.query), `the query must not carry the question mark, got: ${first!.query}`);

  const second = liveFactRetry({ request: REQUEST, today: TODAY, newest: null, attempts: 1, searched: true, limit: 2 });
  check(second !== null, "the second extra search was skipped");
  check(second!.attempt === 2, `expected the second extra attempt, got ${second!.attempt}`);
  check(second!.news === true, "the second attempt must use the day's news index");
  check(second!.windowDays === 1, `expected a one-day window, got ${second!.windowDays}`);

  // The allowance is whatever the cap is set to: once it is spent the turn answers instead of
  // searching forever. Asserted against the rule with the cap passed in, so the cap itself can be
  // set to one or two on the line without rewriting this test.
  check(
    liveFactRetry({ request: REQUEST, today: TODAY, newest: null, attempts: 2, searched: true, limit: 2 }) === null,
    "a search past the cap was allowed",
  );
});

Deno.test("a source dated today ends the retries, and a figure that does not change gets none", () => {
  check(
    liveFactRetry({ request: REQUEST, today: TODAY, newest: NOW, attempts: 0, searched: true }) === null,
    "a today-dated figure was searched for again",
  );
  check(
    liveFactRetry({ request: "لخص لي النص ده", today: TODAY, newest: YESTERDAY, attempts: 0, searched: true }) === null,
    "a request whose answer does not change was re-searched",
  );
  check(
    liveFactRetry({ request: REQUEST, today: TODAY, newest: YESTERDAY, attempts: 0, searched: false }) === null,
    "a turn with no search result was re-searched",
  );
  // Undated evidence is not today's figure either.
  check(
    liveFactRetry({ request: REQUEST, today: TODAY, newest: null, attempts: 0, searched: true }) !== null,
    "undated evidence for a live figure ended the turn",
  );
});

Deno.test("the turn does not stop at a figureless result, and stops as soon as a figure arrives", async () => {
  const tool: AgentTool = {
    name: "web.search",
    description: "بحث حي في الويب عند طلب معلومة حديثة.",
    effect: "read",
    available: true,
  };
  // The provider fixture, in the live shape: the first search comes back with a today-dated page that
  // carries no figure at all (the video about something else), the second with today's rate.
  const fixture = [
    {
      title: "تصحيح ومعالجة أرصاد GNSS الاستاتيكية باستخدام Leica Infinity",
      url: "https://www.youtube.com/watch?v=n8gDhe6jN18",
      published_date: "2026-12-10",
      content: "Static GNSS Data Processing.",
    },
    { title: "سعر الدولار في مصر", url: "https://example.com/usd", published_date: "2026-12-10", content: "سعر الدولار 50.40 جنيه" },
  ];
  let searches = 0;
  const queries: string[] = [];
  const decisions: string[] = [];
  // Loop state, never a tool argument: the marker inside the input is the production defect that
  // killed the turn with tool_not_registered_or_invalid_input.
  let attempts = 0;
  const entries: Array<{ tool: string; result: string }> = [];

  const plan = async (_messages: unknown[], _tools: unknown[], step: number): Promise<AgentDecision> => {
    // The first search is the turn's own opening step, the same way the router's planner opens a
    // live-fact request: the retries below only exist once something has come back.
    if (searches === 0) {
      decisions.push("search:0");
      return { action: "tool", tool: "web.search", input: { query: REQUEST } };
    }
    const retry = liveFactRetry({
      request: REQUEST,
      today: TODAY,
      newest: liveFactFigureDate(entries, REQUEST),
      attempts,
      searched: searches > 0,
    });
    if (retry) {
      decisions.push(`retry:${retry.attempt}`);
      return { action: "tool", tool: "web.search", input: { query: retry.query } };
    }
    decisions.push(`respond:${step}`);
    const date = liveFactNewestEvidence(entries, REQUEST)?.date ?? "";
    return { action: "respond", answer: `أحدث سعر للدولار 50.40 جنيه${date ? ` بتاريخ ${date}` : ""}` };
  };

  const result = await runAgentLoop({
    messages: [{ role: "user", content: REQUEST }],
    tools: [tool],
    maxSteps: 5,
    plan,
    toolWorkRequired: () => true,
    async execute(_tool, input) {
      const row = fixture[searches] ?? fixture[fixture.length - 1];
      searches += 1;
      queries.push(String(input.query ?? ""));
      entries.push({ tool: "web.search", result: JSON.stringify({ data: { results: [row] } }) });
      attempts = searches > 1 ? attempts + 1 : attempts;
      return { data: { results: [row] } };
    },
  });

  // Two searches: the first found no figure, the second found today's, and the turn answered there
  // instead of spending the rest of its allowance on a figure it already had.
  check(searches === 2, `expected the search to run twice, got ${searches}`);
  check(queries[1]?.includes(TODAY) === true, `the second search must aim at today, got: ${queries[1]}`);
  check(decisions[1] === "retry:1", `expected a retry before any answer, got: ${decisions.join(",")}`);
  check(!decisions.slice(0, 2).some((line) => line.startsWith("respond")), "the turn answered before re-searching");
  check(result.status === "completed", `expected an answer after the retry, got ${result.status}`);
  check(result.status === "completed" && result.answer.includes("2026-12-10"), "the answer must carry today's date");
});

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

Deno.test("a news question keeps the pile's newest date, and a figure question asks for a figure", () => {
  const rows = [
    { title: "أخبار التقنية", url: "https://example.com/1", published_date: "2026-12-10", content: "خبر اليوم" },
    { title: "قديم", url: "https://example.com/2", published_date: "2026-12-08", content: "خبر قديم" },
  ];
  const entries = [{ tool: "web.search", result: JSON.stringify({ data: { results: rows } }) }];
  check(asksForFigure("سعر الدولار النهارده في مصر؟"), "a rate question was not a figure question");
  check(!asksForFigure("أخبار التقنية النهاردة؟"), "a news question was treated as a figure question");
  check(liveFactNewestEvidence(entries, "أخبار التقنية النهاردة؟")?.date === "2026-12-10", "today's news was dated wrongly");
  check(newestFigureDate(entries) === null, "a row with no figure produced a figure date");
});

Deno.test("a figure from a page about something else does not end the search", () => {
  // The hole the retry left open: any number anywhere counted as the figure he asked for. A tomato
  // price dated today closed the dollar search, and the answer was free to quote it as the rate.
  const tomato = {
    title: "سعر الطماطم النهاردة في سوق العبور",
    url: "https://example.com/tomato",
    published_date: "2026-12-10",
    content: "سعر كيلو الطماطم 12.50 جنيه النهاردة.",
  };
  const bank = {
    title: "تحويل العملات وأسعار الصرف - بنك فيصل الإسلامي",
    url: "https://www.faisalbank.com.eg/ar/CurrencyCalculator",
    published_date: null,
    content: "دولار امريكي البيع الشراء 54.01 54.11 اخر تحديث في 2026-12-09.",
  };
  const pile = (rows: unknown[]) => [{ tool: "web.search", result: JSON.stringify({ data: { results: rows } }) }];

  // Both rows carry a number. Only one of them is about the dollar.
  const both = pile([tomato, bank]);
  check(newestFigureDate(both)?.date === "2026-12-10", `expected any figure to be dated today, got ${newestFigureDate(both)?.date}`);
  const subject = newestSubjectFigure(both, REQUEST);
  check(subject?.date?.date === "2026-12-09", `expected the dollar row's date, got ${subject?.date?.date}`);
  check(subject?.title.includes("بنك فيصل") === true, `expected the bank row, got ${subject?.title}`);
  check(liveFactFigureDate(both, REQUEST)?.date === "2026-12-09", "the tomato price dated the dollar question");

  // With nothing about the dollar in the pile, the search is not over: the tomato price cannot stand
  // in for the rate, and the date that decides that is null. That is the retry's own signal, so this
  // assertion holds whatever the allowance is set to.
  const elsewhere = pile([tomato]);
  check(liveFactFigureDate(elsewhere, REQUEST) === null, "a page about something else produced the figure's date");
  check(
    liveFactRetry({ request: REQUEST, today: TODAY, newest: liveFactFigureDate(elsewhere, REQUEST), attempts: 0, searched: true }) !== null,
    "the search ended with no figure about the subject",
  );

  // The wording of the answer still gets the only date the pile has, so the turn does not tell him
  // its sources are undated when one of them states a date.
  check(liveFactNewestEvidence(elsewhere, REQUEST)?.date === "2026-12-10", "the instruction lost the only date it had");
});

Deno.test("a retry's tool input is the schema's own field and nothing else", async () => {
  // The production defect: the retry planned web.search with {"query": "...", "live_retry": 1}, the
  // tool's schema allows `query` alone, so the call came back tool_not_registered_or_invalid_input
  // and the turn died on a failure it caused itself. The marker is loop state, and this test holds
  // the input to the schema: the same validation that caught it in production catches it here.
  const tool = getRegisteredTool("web.search");
  check(tool !== null, "web.search is not registered");
  const schemaFields = Object.keys((tool!.inputSchema as { properties?: Record<string, unknown> }).properties ?? {});
  check(schemaFields.length === 1 && schemaFields[0] === "query", `unexpected web.search schema: ${schemaFields.join(",")}`);

  // The shape that broke production is rejected by the tool's own validation.
  check(validateToolInput(tool!, { query: "سعر الدولار", live_retry: 1 }) === false, "the schema accepted a control field");

  const inputs: Array<Record<string, unknown>> = [];
  let searches = 0;
  let attempts = 0;
  const entries: Array<{ tool: string; result: string }> = [];
  // The retry is owed because the first search came back with no figure in it, which is the case
  // that still runs one: a today-dated page about something else, then today's rate.
  const rows = [
    {
      title: "تصحيح ومعالجة أرصاد GNSS الاستاتيكية باستخدام Leica Infinity",
      published_date: "2026-12-10",
      content: "Static GNSS Data Processing.",
    },
    { title: "سعر الدولار في مصر", published_date: "2026-12-10", content: "سعر الدولار 54.20 جنيه" },
  ];

  const result = await runAgentLoop({
    messages: [{ role: "user", content: REQUEST }],
    tools: [tool!],
    maxSteps: 5,
    plan: async () => {
      if (searches === 0) return { action: "tool", tool: "web.search", input: { query: REQUEST } };
      const retry = liveFactRetry({
        request: REQUEST,
        today: TODAY,
        newest: liveFactFigureDate(entries, REQUEST),
        attempts,
        searched: true,
      });
      // Exactly what the router sends: the query, and the marker kept beside the loop.
      if (retry) return { action: "tool", tool: "web.search", input: { query: retry.query } };
      return { action: "respond", answer: "أحدث سعر 54.20 جنيه (2026-12-10)" };
    },
    toolWorkRequired: () => true,
    async execute(_tool, input) {
      inputs.push(input);
      if (!validateToolInput(tool!, input)) throw new Error("tool_not_registered_or_invalid_input");
      const row = rows[searches] ?? rows[rows.length - 1];
      searches += 1;
      entries.push({ tool: "web.search", result: JSON.stringify({ data: { results: [row] } }) });
      attempts = searches > 1 ? attempts + 1 : attempts;
      return { data: { results: [row] } };
    },
  });

  check(inputs.length === 2, `expected two searches, got ${inputs.length}`);
  for (const input of inputs) {
    const keys = Object.keys(input).sort();
    check(keys.length === 1 && keys[0] === "query", `a tool input carried more than the schema allows: ${keys.join(",")}`);
  }
  check(result.status === "completed", `expected an answer, got ${result.status}`);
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

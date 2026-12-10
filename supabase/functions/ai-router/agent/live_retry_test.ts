// supabase/functions/ai-router/agent/live_retry_test.ts
//
// The live run that named this: «سعر الدولار النهارده في مصر؟» answered with 9 December's rate and
// "no data up to 10 December". One stale search is the first attempt, not the end of the turn.

import { asksForFigure, liveFactExhausted, liveFactNewestEvidence, liveFactRetry, newestFigureDate } from "./live_retry.ts";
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

Deno.test("a live figure that came back yesterday is asked again, aimed at today", () => {
  const first = liveFactRetry({ request: REQUEST, today: TODAY, newest: YESTERDAY, attempts: 0, searched: true });
  check(first !== null, "a stale first source ended the turn");
  check(first!.attempt === 1, `expected the first extra attempt, got ${first!.attempt}`);
  check(first!.query.includes(TODAY), `the query must carry today's date, got: ${first!.query}`);
  check(first!.timeRange === "day", `the query must ask for the day, got: ${first!.timeRange}`);
  check(!/[؟?]/u.test(first!.query), `the query must not carry the question mark, got: ${first!.query}`);

  const second = liveFactRetry({ request: REQUEST, today: TODAY, newest: YESTERDAY, attempts: 1, searched: true });
  check(second !== null, "the second extra search was skipped");
  check(second!.attempt === 2, `expected the second extra attempt, got ${second!.attempt}`);
  check(second!.news === true, "the second attempt must use the day's news index");
  check(second!.windowDays === 1, `expected a one-day window, got ${second!.windowDays}`);

  // Two more is the whole allowance: after them the turn answers instead of searching forever.
  check(
    liveFactRetry({ request: REQUEST, today: TODAY, newest: YESTERDAY, attempts: 2, searched: true }) === null,
    "a third extra search was allowed",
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

Deno.test("every attempt stale is the exhausted case, and only then", () => {
  check(
    liveFactExhausted({ request: REQUEST, today: TODAY, newest: YESTERDAY, attempts: 2, searched: true }),
    "two spent attempts on a stale figure were not reported as exhausted",
  );
  check(
    !liveFactExhausted({ request: REQUEST, today: TODAY, newest: YESTERDAY, attempts: 1, searched: true }),
    "the turn was called exhausted with an attempt left",
  );
  check(
    !liveFactExhausted({ request: REQUEST, today: TODAY, newest: NOW, attempts: 2, searched: true }),
    "a today-dated figure was called exhausted",
  );
});

Deno.test("the turn does not stop at the first stale result, and stops as soon as today's arrives", async () => {
  const tool: AgentTool = {
    name: "web.search",
    description: "بحث حي في الويب عند طلب معلومة حديثة.",
    effect: "read",
    available: true,
  };
  // The provider fixture: the first search answers with yesterday's page, the second with today's.
  const fixture = [
    { published_date: "2026-12-09", content: "سعر الدولار 50.25 جنيه" },
    { published_date: "2026-12-10", content: "سعر الدولار 50.40 جنيه" },
  ];
  let searches = 0;
  const queries: string[] = [];
  let attempts = 0;
  let newest: { date: string; clear: boolean } | null = null;
  const decisions: string[] = [];

  const plan = async (_messages: unknown[], _tools: unknown[], step: number): Promise<AgentDecision> => {
    // The first search is the turn's own opening step, the same way the router's planner opens a
    // live-fact request: the retries below only exist once something has come back.
    if (searches === 0) {
      decisions.push("search:0");
      return { action: "tool", tool: "web.search", input: { query: REQUEST } };
    }
    const retry = liveFactRetry({ request: REQUEST, today: TODAY, newest, attempts, searched: searches > 0 });
    if (retry) {
      decisions.push(`retry:${retry.attempt}`);
      return { action: "tool", tool: "web.search", input: { query: retry.query, live_retry: retry.attempt } };
    }
    decisions.push(`respond:${step}`);
    const dated = newest ? ` (${newest.date})` : "";
    return { action: "respond", answer: `أحدث سعر 50.40 جنيه${dated}` };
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
      newest = { date: row.published_date, clear: true };
      attempts = typeof input.live_retry === "number" ? input.live_retry : attempts;
      return { data: { results: [row] } };
    },
  });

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

  // And with that date, the retry fires instead of standing down.
  const retry = liveFactRetry({ request: REQUEST, today: TODAY, newest: figure, attempts: 0, searched: true });
  check(retry !== null, "the turn answered on a stale figure because a today-dated row had no number in it");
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
  let newest: { date: string; clear: boolean } | null = null;
  const rows = [
    { published_date: "2026-12-09", content: "سعر الدولار 54.01 جنيه" },
    { published_date: "2026-12-10", content: "سعر الدولار 54.20 جنيه" },
  ];

  const result = await runAgentLoop({
    messages: [{ role: "user", content: REQUEST }],
    tools: [tool!],
    maxSteps: 5,
    plan: async () => {
      if (searches === 0) return { action: "tool", tool: "web.search", input: { query: REQUEST } };
      const retry = liveFactRetry({ request: REQUEST, today: TODAY, newest, attempts, searched: true });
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
      newest = { date: row.published_date, clear: true };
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

// supabase/functions/ai-router/agent/live_retry_test.ts
//
// The live run that named this: «سعر الدولار النهارده في مصر؟» answered with 9 December's rate and
// "no data up to 10 December". One stale search is the first attempt, not the end of the turn.

import { liveFactExhausted, liveFactRetry } from "./live_retry.ts";
import { runAgentLoop, type AgentDecision, type AgentTool } from "./orchestrator.ts";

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

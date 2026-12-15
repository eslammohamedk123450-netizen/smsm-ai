// supabase/functions/ai-router/agent/argument_prefill_test.ts
//
// The value in the sentence, put where the tool needs it - and only when there is exactly one of it.
//
// Live on 14 Dec: «ساهم بيه <url>» opened contributions correctly and the planner called it twice with
// an empty input while the link sat in the message. These tests pin the narrow rules that let the turn
// work without ever choosing a value on the person's behalf.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { ambiguousValueQuestion, emailsIn, fillEmptyQueryFromMessage, prefillRequiredFromMessage, urlsIn } from "./argument_prefill.ts";
import type { AgentTool } from "./orchestrator.ts";

const CONTRIBUTION: AgentTool = {
  name: "contributions.add",
  description: "ساهم بلينك",
  effect: "write",
  requiresApproval: true,
  inputSchema: {
    type: "object",
    properties: {
      link: { type: "string", description: "اللينك زي ما المستخدم بعته بالظبط" },
    },
    required: ["link"],
    additionalProperties: false,
  },
};

const MIXED: AgentTool = {
  name: "calendar.create_event",
  description: "موعد جديد",
  effect: "write",
  inputSchema: {
    type: "object",
    properties: {
      summary: { type: "string" },
      start: { type: "string" },
      end: { type: "string" },
      all_day: { type: "boolean" },
      reminder: { type: "string" },
    },
    required: ["summary", "start", "end", "all_day"],
  },
};

const URL_ONE = "https://raw.githubusercontent.com/github/gitignore/main/README.md";

Deno.test("one URL in the message fills the empty required link, verbatim", () => {
  const result = prefillRequiredFromMessage(CONTRIBUTION, {}, `ساهم بيه ${URL_ONE}`);
  assertEquals(result.filled, ["link"]);
  assertEquals(result.input.link, URL_ONE);
  assertEquals(result.value, URL_ONE);
  assertEquals(result.ambiguity, "none");
  assertEquals(result.stillEmpty, []);
});

Deno.test("what the model sent is never overwritten", () => {
  const sent = "https://github.com/example/other";
  const result = prefillRequiredFromMessage(CONTRIBUTION, { link: sent }, `ساهم بيه ${URL_ONE}`);
  assertEquals(result.filled, []);
  assertEquals(result.input.link, sent);
});

Deno.test("two URLs fill nothing and say so", () => {
  const message = `قارن ${URL_ONE} مع https://example.com/second`;
  const result = prefillRequiredFromMessage(CONTRIBUTION, {}, message);
  assertEquals(result.filled, []);
  assertEquals(result.input.link, undefined);
  assertEquals(result.ambiguity, "more_than_one_url");
  assertEquals(result.stillEmpty, ["link"]);
  assert(ambiguousValueQuestion(result.ambiguity).includes("أكتر من لينك"));
});

Deno.test("a link and an address together fill nothing, and two addresses fill nothing", () => {
  const both = prefillRequiredFromMessage(CONTRIBUTION, {}, `ساهم بيه ${URL_ONE} وكلمني على a@b.com`);
  assertEquals(both.filled, []);
  assertEquals(both.ambiguity, "url_and_email");
  const twoMails = prefillRequiredFromMessage(CONTRIBUTION, {}, "ابعت لـ a@b.com و c@d.com");
  assertEquals(twoMails.filled, []);
  assertEquals(twoMails.ambiguity, "more_than_one_email");
});

Deno.test("one address fills a required string field", () => {
  const result = prefillRequiredFromMessage(CONTRIBUTION, {}, "ساهم بيه a@b.com");
  assertEquals(result.input.link, "a@b.com");
  assertEquals(result.filled, ["link"]);
});

Deno.test("only required string fields are filled, and only the empty ones", () => {
  const result = prefillRequiredFromMessage(MIXED, { summary: "اجتماع", all_day: false }, `كلمني على ${URL_ONE}`);
  // start and end are required strings and empty, so they get the value; summary was sent and stands;
  // all_day is required but not a string; reminder is a string but not required.
  assertEquals(result.filled, ["start", "end"]);
  assertEquals(result.input.summary, "اجتماع");
  assertEquals(result.input.all_day, false);
  assertEquals(result.input.reminder, undefined);
  assertEquals(result.input.start, URL_ONE);
});

Deno.test("a tool with nothing required is left exactly as it came", () => {
  const readTool: AgentTool = { name: "reading.link_summary", description: "لخص رابط", effect: "read" };
  const result = prefillRequiredFromMessage(readTool, { url: "x" }, URL_ONE);
  assertEquals(result.input, { url: "x" });
  assertEquals(result.filled, []);
});

Deno.test("url and email extraction is deduplicated and keeps order", () => {
  assertEquals(urlsIn(`${URL_ONE} ثم ${URL_ONE}`), [URL_ONE]);
  assertEquals(emailsIn("a@b.com و c@d.com و a@b.com"), ["a@b.com", "c@d.com"]);
  assertEquals(urlsIn("مفيش لينك"), []);
});

Deno.test("a search phrase the model left empty is filled with the person's own sentence", () => {
  // 15 Dec, live on v377: «الدولار بكام النهاردة» and «الدهب عيار ٢١ بكام النهاردة» both chose
  // research.deep_search, both sent it with no `query`, and both ended asking him for the topic he had
  // just given. Nothing in either sentence is a URL, so the URL prefill had nothing to offer.
  const tool: AgentTool = {
    name: "research.deep_search",
    description: "search",
    effect: "read",
    available: true,
    inputSchema: { type: "object", required: ["query"], properties: { query: { type: "string" }, pages: { type: "integer" } } },
  };
  const filled = fillEmptyQueryFromMessage(tool, { pages: 3 }, "الدولار بكام النهاردة");
  assertEquals(filled?.input.query, "الدولار بكام النهاردة", "the message is the query");
  assertEquals(filled?.filled.join(), "query", "and the field it filled is named");
  assertEquals(fillEmptyQueryFromMessage(tool, { query: "سعر الدولار" }, "الدولار بكام النهاردة"), null, "a query the model did send is never overwritten");
  assertEquals(fillEmptyQueryFromMessage(tool, {}, ""), null, "an empty message fills nothing");
});

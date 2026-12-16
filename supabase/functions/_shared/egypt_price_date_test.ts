import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildEgyptGrounding, publishedDate } from "./egypt_grounding.ts";

// A date is a fact like a price: it is on the line or it is not stated.
//
// The live sentence these pin, on v473, 16 Dec 2026: «الدولار بكام النهاردة؟» was answered with 52.49 and
// then «والنهاردة الأحد 15 مارس 2026». Every priced line in the block carried a price, a title and a url
// and no date at all, so the one thing the question asked for had nothing behind it and the answer supplied
// a date from nowhere. The fix is not to compute the date into the sentence - that produces something that
// looks sourced and is not - it is to put the date the source states on the line, and to forbid a date the
// lines do not carry.

function fakeFetch(routes: { tavily: unknown; pages?: Record<string, string>; seen?: string[] }) {
  return (input: string, init?: Record<string, unknown>): Promise<Response> => {
    const url = String(input);
    routes.seen?.push(init?.body ? String(init.body) : url);
    if (url.includes("api.tavily.com")) return Promise.resolve(new Response(JSON.stringify(routes.tavily), { status: 200 }));
    const page = Object.entries(routes.pages ?? {}).find(([key]) => url.includes(key));
    if (!page) return Promise.resolve(new Response("not found", { status: 404 }));
    return Promise.resolve(new Response(page[1], { status: 200 }));
  };
}

const NOW = new Date("2026-12-16T09:00:00Z");
const ASK = "الدولار بكام النهاردة في مصر؟";

Deno.test("only an exact real calendar day, or one explicit RFC-822 timestamp, is a date", () => {
  // The reviewer measured the first version inventing dates out of shapes it half-understood, and an
  // invented date on the line is worse than no date: the line is what licenses the answer to date itself.
  assertEquals(publishedDate("2026-12-16"), "2026-12-16");
  assertEquals(publishedDate("Wed, 16 Dec 2026 05:37:29 GMT"), "2026-12-16");
  assertEquals(publishedDate("16 Dec 2026 05:37:29 +0300"), "2026-12-16");
  // What it used to invent, and now refuses.
  assertEquals(publishedDate("2026"), null);
  assertEquals(publishedDate("Dec 2026"), null);
  assertEquals(publishedDate("16 Dec"), null);
  assertEquals(publishedDate("March 15"), null);
  assertEquals(publishedDate("2026-13-45"), null);
  assertEquals(publishedDate("2026-02-31"), null);
  assertEquals(publishedDate("2026-12-16extra"), null);
  // The provider's own ISO-with-time shape is unambiguous, so it is read; a partial one is not.
  assertEquals(publishedDate("2026-12-16T05:37:29Z"), "2026-12-16");
  assertEquals(publishedDate("2026-12-16T05:37:29+03:00"), "2026-12-16");
  assertEquals(publishedDate("16 Dec 2026 05:37:29 +9999"), null);
  assertEquals(publishedDate("16 Dec 2026 25:00:00 +0300"), null);
  assertEquals(publishedDate(""), null);
  assertEquals(publishedDate(null), null);
  assertEquals(publishedDate("مش تاريخ"), null);
});

Deno.test("the offset never moves the day: the publisher's day is the fact", () => {
  // Converting 00:30 +0300 back to UTC prints the 15th and makes the line disagree with the page it cites.
  assertEquals(publishedDate("Wed, 16 Dec 2026 00:30:00 +0300"), "2026-12-16");
  assertEquals(publishedDate("Wed, 16 Dec 2026 23:30:00 -0500"), "2026-12-16");
});

Deno.test("the price search asks the provider for the date, because the answer is asked for the date", async () => {
  const seen: string[] = [];
  const fetchImpl = fakeFetch({
    seen,
    tavily: { results: [{ title: "سعر الدولار", url: "https://www.youm7.com/story/1", content: "الدولار 52.49 جنيه", published_date: "2026-12-16" }] },
  });
  await buildEgyptGrounding({ text: ASK, tavilyKey: "k", now: NOW, fetchImpl });
  const body = seen.find((entry) => entry.includes("search_depth")) ?? "";
  assert(body.includes("include_published_date"), body);
});

Deno.test("a priced line carries the date its source states", async () => {
  const fetchImpl = fakeFetch({
    tavily: { results: [{ title: "سعر الدولار اليوم", url: "https://www.youm7.com/story/1", content: "الدولار 52.49 جنيه", published_date: "2026-12-16" }] },
  });
  const grounding = await buildEgyptGrounding({ text: ASK, tavilyKey: "k", now: NOW, fetchImpl });
  assert(grounding, "a block is built");
  const line = grounding!.block.split("\n").find((entry) => /^1\./u.test(entry)) ?? "";
  assert(line.includes("2026-12-16"), line);
  assert(line.includes("https://www.youm7.com/story/1"), line);
});

Deno.test("a priced line with no date carries none, and the block forbids inventing one", async () => {
  const fetchImpl = fakeFetch({
    tavily: { results: [{ title: "سعر الدولار", url: "https://www.youm7.com/story/2", content: "الدولار 52.49 جنيه", published_date: null }] },
  });
  const grounding = await buildEgyptGrounding({ text: ASK, tavilyKey: "k", now: NOW, fetchImpl });
  assert(grounding, "a block is built");
  const line = grounding!.block.split("\n").find((entry) => /^1\./u.test(entry)) ?? "";
  assert(line.includes("52.49"), line);
  // No date on the line, and nothing that looks like one.
  assert(!/20\d{2}-\d{2}-\d{2}/u.test(line), line);
  assert(!line.includes("النهاردة"), line);
  // And the rule that makes a date without a line impossible is in the block, in his own terms.
  assert(grounding!.block.includes("لو السطر مفيهوش تاريخ، متقولش تاريخ خالص"), grounding!.block);
  assert(grounding!.block.includes("قول إن السعر ده من غير تاريخ ظاهر"), grounding!.block);
});

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildEgyptGrounding } from "./egypt_grounding.ts";
import { sourcesLine } from "./sources_line.ts";

// A price with no source line is the same defect as a date with no source: a fact in the answer with
// nothing behind it that a person can open.
//
// Measured on v473, 16 Dec: a dollar answer gave 52.49 with no sources line, on a build where search
// answers carried one. The reason was structural, not stylistic - the sources line is written from the
// rows the turn opened, and a price turn opens no tool at all: the block is built before the model is
// asked. So the block now hands its own rows to the same function every other answer uses.

function fakeFetch(tavily: unknown) {
  return (input: string): Promise<Response> => {
    const url = String(input);
    if (url.includes("api.tavily.com")) return Promise.resolve(new Response(JSON.stringify(tavily), { status: 200 }));
    return Promise.resolve(new Response("not found", { status: 404 }));
  };
}

const NOW = new Date("2026-12-16T09:00:00Z");
const ASK = "الدولار بكام النهاردة؟";

Deno.test("the price block hands the sources line the same rows it shows", async () => {
  const fetchImpl = fakeFetch({
    results: [
      { title: "سعر الدولار اليوم — اليوم السابع", url: "https://www.youm7.com/story/1", content: "الدولار 52.49 جنيه", published_date: "2026-12-16" },
      { title: "أسعار الدولار في البنوك — مصراوي", url: "https://www.masrawy.com/story/2", content: "الدولار 52.60 جنيه", published_date: "2026-12-16" },
    ],
  });
  const grounding = await buildEgyptGrounding({ text: ASK, tavilyKey: "k", now: NOW, fetchImpl });
  assert(grounding, "a block is built");
  const rows = grounding!.rows ?? [];
  assertEquals(rows.length, 2);
  assertEquals(rows[0], { url: "https://www.youm7.com/story/1", title: "سعر الدولار اليوم — اليوم السابع", published: "2026-12-16" });
  // The same rows the block shows, not a second list: every numbered line's url is in `rows`.
  for (const line of grounding!.block.split("\n").filter((entry) => /^\d\./u.test(entry))) {
    const url = line.split(" — ").find((part) => part.startsWith("http")) ?? "";
    assert(url.length > 0, line);
    assert(rows.some((row) => row.url === url), `the block shows a row the sources line does not have: ${line}`);
  }
});

Deno.test("the line the code writes from them carries the link and the date", async () => {
  const fetchImpl = fakeFetch({
    results: [{ title: "سعر الدولار اليوم", url: "https://www.youm7.com/story/1", content: "الدولار 52.49 جنيه", published_date: "2026-12-16" }],
  });
  const grounding = await buildEgyptGrounding({ text: ASK, tavilyKey: "k", now: NOW, fetchImpl });
  const line = sourcesLine(grounding?.rows ?? []);
  assert(line, "a sources line is written");
  assert(line!.includes("https://www.youm7.com/story/1"), line!);
  assert(line!.includes("2026-12-16"), line!);
});

Deno.test("a row whose source stated no date gets a line without one", async () => {
  const fetchImpl = fakeFetch({
    results: [{ title: "سعر الدولار", url: "https://www.youm7.com/story/3", content: "الدولار 52.49 جنيه", published_date: null }],
  });
  const grounding = await buildEgyptGrounding({ text: ASK, tavilyKey: "k", now: NOW, fetchImpl });
  const line = sourcesLine(grounding?.rows ?? []) ?? "";
  assert(line.includes("https://www.youm7.com/story/3"), line);
  assert(!/\(\d{4}-\d{2}-\d{2}\)/u.test(line), line);
});

Deno.test("nothing offered means no line, not a line naming a page the answer did not use", async () => {
  const fetchImpl = fakeFetch({
    results: [{ title: "آيفون 17 — Alibaba", url: "https://www.alibaba.com/product/1", content: "السعر 106,666 جنيه", published_date: "2026-12-16" }],
  });
  const grounding = await buildEgyptGrounding({ text: "بكام الآيفون 17 في مصر؟", tavilyKey: "k", now: NOW, fetchImpl });
  assert(grounding, "the honest block is built");
  assertEquals(grounding!.rows, []);
  assertEquals(sourcesLine(grounding!.rows ?? []), null);
});

// skills/families/reading_test.ts
//
// The reader has two modes, and the second one exists because of a failure: «اللي في اللينك ده» asked
// for the page's own contents, and a summary is not the contents. Content mode returns the page text
// with no model in the loop, so there is nothing to invent and nothing to check afterwards.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { READING_SKILLS } from "./reading.ts";

const spec = READING_SKILLS.find((skill) => skill.id === "reading.link_summary")!;
const run = spec.run;
if (!run) throw new Error("reading.link_summary has no runner");

const PAGE_HTML = `<html><head><title>عنوان الصفحة</title></head><body>${
  "<p>الذهب يتراجع مع صعود الدولار في الأسواق العالمية اليوم، والتقرير يشرح الأثر على الأسعار.</p>".repeat(10)
}</body></html>`;

/** A fetch that serves one page, and can be put back exactly as it was. */
function servePage(): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(PAGE_HTML, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } })) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

Deno.test("reading.link_summary: content mode returns what is on the page, with no model in the loop", async () => {
  const restore = servePage();
  let llmCalls = 0;
  try {
    const ctx = {
      llm: async () => {
        llmCalls += 1;
        return "ملخص من الموديل";
      },
    } as unknown as Parameters<typeof run>[1];
    const result = await run({ url: "https://example.com/news", mode: "content" }, ctx);
    assertEquals(result.ok, true);
    assert(String(result.text).includes("الذهب يتراجع"), "the page's own words are not in the answer");
    assertEquals(llmCalls, 0, "content mode asked a model for a summary");
  } finally {
    restore();
  }
});

Deno.test("reading.link_summary: the mode is declared, so the model can choose it", () => {
  const props = spec.props as Record<string, { enum?: string[] }>;
  assertEquals(props.mode?.enum?.includes("content"), true, "content is not a mode the model can name");
  assertEquals(props.mode?.enum?.includes("summary"), true, "summary is not a mode the model can name");
  assertEquals(spec.required, ["url"]);
});

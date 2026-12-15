// skills/families/reading_test.ts
//
// The reader has two modes, and the second one exists because of a failure: «اللي في اللينك ده» asked
// for the page's own contents, and a summary is not the contents. Content mode returns the page text
// with no model in the loop, so there is nothing to invent and nothing to check afterwards.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { READING_SKILLS } from "./reading.ts";

const spec = READING_SKILLS.find((skill) => skill.id === "reading.link_summary")!;
type Ctx = Parameters<typeof spec.run>[1];

const PAGE_HTML = `<html><head><title>عنوان الصفحة</title></head><body>${
  "<p>الذهب يتراجع مع صعود الدولار في الأسواق العالمية اليوم، والتقرير يشرح الأثر على الأسعار.</p>".repeat(10)
}</body></html>`;

/** A fetch that serves one page, and counts the calls it took. */
function servePage(): { restore: () => void; calls: () => number } {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response(PAGE_HTML, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  }) as typeof fetch;
  return { restore: () => { globalThis.fetch = original; }, calls: () => calls };
}

Deno.test("link_summary: content mode returns what is on the page, with no model in the loop", async () => {
  const server = servePage();
  let llmCalls = 0;
  try {
    const result = await spec.run(
      { url: "https://example.com/news", mode: "content" },
      {
        llm: async () => {
          llmCalls += 1;
          return "ملخص من الموديل";
        },
      } as unknown as Ctx,
    );
    assertEquals(result.ok, true);
    assert(String(result.text).includes("الذهب يتراجع"), "the page's own words are not in the answer");
    assertEquals(llmCalls, 0, "content mode asked a model for a summary");
  } finally {
    server.restore();
  }
});

Deno.test("link_summary: the mode is declared, so the model can choose it", () => {
  const props = spec.props as Record<string, { enum?: string[] }>;
  assertEquals(props.mode?.enum, ["summary", "content"]);
  assertEquals(spec.required, ["url"]);
  // The default is the summary: a call that names no mode is the behaviour that existed before.
  assert((props.mode?.description ?? "").includes("summary"));
});

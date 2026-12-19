// A link he sends is read, and the answer can be checked against the page.
//
// The link path is the one the router takes before any model decides: classifyPreRoute finds the URL
// in his message and runLinkRead calls reading.link_summary directly. Until now the read itself was
// never exercised by a test - the only link test that could run was the refusal for a private
// address, because everything past it needed the network. The page below is served by standing in
// for the global fetch, so the real readPage, the real HTML-to-text and the real prompt all run:
// what is proven is that the page's own sentence reaches the model, and that a reply quoting it
// survives the guard while an invented one does not.
import { assertEquals } from "jsr:@std/assert@1";
import { runSkill } from "./skills/runner.ts";
import { stubCtx } from "./skills/tests/_stub.ts";
import { classifyPreRoute, guardPageClaims, pageMissingReply } from "./agent/pre_route.ts";

const URL_READ = "https://example.com/report";
const QUOTE = "ارتفع سعر القمح 12% في الربع الأول من 2026";
const PAGE_HTML = `<!doctype html><html><head><title>تقرير السوق</title></head><body>
<article>
<h1>تقرير السوق</h1>
<p>${QUOTE}، بحسب تقرير وزارة الزراعة الذي صدر يوم الخميس.</p>
<p>${"ويتابع التقرير أن المخزون الاستراتيجي كافٍ لستة أشهر، وأن الاستيراد تراجع بعد قرار الجمارك.".repeat(4)}</p>
</article></body></html>`;

/** Serve one page in place of the network, and put the real fetch back afterwards. */
async function withPage<T>(html: string, run: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } })) as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = real;
  }
}

Deno.test("a link in the message is the link the router reads, before any model chooses", () => {
  const route = classifyPreRoute(`لخصلي ${URL_READ}`);
  assertEquals(route, { kind: "link", url: URL_READ });
  // And a page reference with no link anywhere is still the honest sentence, not a summary.
  assertEquals(classifyPreRoute("الصفحة دي فيها إيه؟", ""), { kind: "no_page" });
  assertEquals(pageMissingReply(true).includes("ابعتلي الرابط"), true);
});

Deno.test("the page's own sentence reaches the model that writes the summary", async () => {
  const { ctx, capture } = stubCtx(`${QUOTE}.\n\n- المخزون كافٍ لستة أشهر.\n- الاستيراد تراجع.`);
  const result = await withPage(PAGE_HTML, () => runSkill("reading.link_summary", { url: URL_READ }, ctx));
  assertEquals(result.ok, true);
  assertEquals(capture.calls, 1, "the model was not asked to summarise the page");
  assertEquals(capture.users[0].includes(QUOTE), true, "the page text never reached the model");
  assertEquals(String(result.text).includes(QUOTE), true, "the summary does not quote the page");
});

Deno.test("a reply that quotes the page survives the guard, and an invented one does not", async () => {
  const { ctx } = stubCtx();
  const result = await withPage(PAGE_HTML, () => runSkill("reading.link_summary", { url: URL_READ }, ctx));
  const pageText = String((result as { data?: { pageText?: unknown } }).data?.pageText ?? "");
  // The real skill returns the page text beside the summary, which is what the guard checks against.
  assertEquals(pageText.includes(QUOTE), true, "the skill did not hand the page text to the guard");

  const honest = `لخّصت الصفحة: ${QUOTE}.\n\nالمصدر: ${URL_READ}`;
  assertEquals(guardPageClaims(honest, { url: URL_READ, readOk: true, pageText }), honest);

  // The guard checks what the answer puts in quotes: a quoted line that is not on the page.
  const invented = "الصفحة تقول «القمح ارتفع 40% والتصدير توقف تماما» وهذا أهم ما فيها.\n\nالمصدر: " + URL_READ;
  const guarded = guardPageClaims(invented, { url: URL_READ, readOk: true, pageText });
  assertEquals(guarded.includes("40%"), false, "an invented quote stood in the answer");
  assertEquals(guarded.includes("مقدرتش أفتح الرابط"), true, "the guard did not replace the invented answer");
});

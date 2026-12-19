// A sources list without links is not a sources list.
//
// Measured 19 Dec, T5 (workspace 743db652, request b2445132): the router stored the reply with its
// links - 1118 characters, starting with «(https://fawsil.com/...)» - and the text that reached the
// person was 466 characters with every URL gone, a sources list of titles only. The router wrote no
// answer_stage row after price_figure_link, so the removal is downstream of it; this test holds the
// router's own output so a regression inside the tree is caught, and its passing says the strip is not
// here.
//
// Owner's instruction, 19 Dec: pin the output, not a guessed filter.

import { assertEquals } from "jsr:@std/assert@1";
import { sourcesBlock, stripLinks } from "./skills/families/research.ts";

Deno.test("the sources block carries one clickable link per page", () => {
  const block = sourcesBlock([
    { title: "سعر آيفون 17 في مصر", url: "https://fawsil.com/2026/12/iphone-17-price-egypt-december-2026.html", index: 1 },
    { title: "مقارنة أسعار", url: "https://www.masrawy.com/news/1", index: 2 },
  ]);
  assertEquals(block.startsWith("المصادر:"), true);
  const links = block.match(/\]\(https?:\/\/[^)\s]+\)/gu) ?? [];
  assertEquals(links.length, 2, "a page in the block has no link");
});

Deno.test("stripping the body's links leaves the sources block's links alone", () => {
  // The composition is strip-then-append, and that order is the property: a link the model wrote in the
  // body goes, and a page we opened stays clickable.
  const body = stripLinks("السعر 86,420 جنيه كما في https://example.com/random [مصدر](https://example.com/x)");
  assertEquals(body.includes("https://example.com"), false, "a link the model wrote survived in the body");
  const served = `${body}\n\n${sourcesBlock([{ title: "فوسيل", url: "https://fawsil.com/2026/12/x.html", index: 1 }])}`;
  assertEquals(/\]\(https?:\/\/fawsil\.com/u.test(served), true, "the served text has no clickable source");
});

Deno.test("any reply that shows a sources list shows at least one link", () => {
  const served = `${stripLinks("نص")}\n\n${sourcesBlock([{ title: "مصري", url: "https://www.masrawy.com/news/1", index: 1 }])}`;
  if (served.includes("المصادر:")) {
    assertEquals(/https?:\/\//u.test(served), true, "a reply lists sources and carries no link");
  }
});

Deno.test("the sources block survives the exit guard that removes foreign links", async () => {
  const { stripForeignLinks } = await import("../_shared/outbound_links.ts");
  const body = "السعر 86,420 جنيه، شوف https://example.com/random لو تحب.";
  const block = sourcesBlock([{ title: "فوسيل", url: "https://fawsil.com/2026/12/x.html", index: 1 }]);
  const served = stripForeignLinks(`${body}\n\n${block}`, ["abc.supabase.co"]);
  assertEquals(served.includes("https://example.com"), false, "a link the model wrote in the body survived");
  assertEquals(served.includes("https://fawsil.com/2026/12/x.html"), true, "the sources block lost its link again");
  assertEquals(served.includes("()"), false, "the guard left empty parentheses where a link was");
});

Deno.test("a streamed answer keeps the sources block, sentence by sentence", async () => {
  // Measured 19 Dec: the JSON exit kept the block and the live reply still lost every link, because the
  // sentence gate finalises one sentence at a time and a source line arrives with no header in front of
  // it. This is the shape that failed: body first, then the block, one release at a time.
  const { createSentenceGate } = await import("./reply_finalize.ts");
  const gate = createSentenceGate({ storageHosts: ["razvryvazmqvvqkzetuo.supabase.co"] });
  const body = "السعر 86,420 جنيه. شوف https://example.com/random لو تحب.\n";
  const block = sourcesBlock([{ title: "فوسيل", url: "https://fawsil.com/2026/12/x.html", index: 1 }]) + "\n";
  let served = gate.push(body).emitText;
  served += gate.push(block).emitText;
  served += gate.finish().emitText;
  assertEquals(served.includes("https://example.com"), false, "a link the model wrote survived the stream");
  assertEquals(served.includes("https://fawsil.com/2026/12/x.html"), true, `the streamed sources block lost its link: ${served}`);
});

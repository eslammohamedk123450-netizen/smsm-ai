// supabase/functions/ai-router/agent/page_read_guard_test.ts
//
// The page-claim guard fires on a read that failed, and on nothing else.
//
// It used to be handed `readOk: false` on every turn whose message carried a URL, so a turn that never
// tried to read a page was replaced by the page-read failure sentence. Measured on 14 Dec: a
// contribution turn produced its approval card and the guard ate it, leaving «مقدرتش أفتح الرابط ده ()»
// with empty parentheses. A turn that produced a card is not a link turn that failed to read.

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { guardPageClaims, pageReadOutcome, pageReadFailedReply, PAGE_READ_TOOLS } from "./pre_route.ts";

const URL_UNDER_TEST = "https://github.com/example/repo";

Deno.test("only a page reader counts as a read attempt", () => {
  assertEquals(pageReadOutcome([]), { attempted: false, ok: false });
  assertEquals(pageReadOutcome([{ kind: "tool", tool: "contributions.add", status: "completed" }]), { attempted: false, ok: false });
  assertEquals(pageReadOutcome([{ kind: "planning", status: "running" }]), { attempted: false, ok: false });
  assertEquals(pageReadOutcome([{ kind: "tool", tool: "reading.link_summary", status: "completed" }]), { attempted: true, ok: true });
  assertEquals(pageReadOutcome([{ kind: "tool", tool: "reading.link_summary", status: "failed" }]), { attempted: true, ok: false });
  assertEquals(
    pageReadOutcome([
      { kind: "tool", tool: "reading.link_summary", status: "failed" },
      { kind: "tool", tool: "reading.link_summary", status: "completed" },
    ]),
    { attempted: true, ok: true },
  );
  assert(PAGE_READ_TOOLS.has("reading.pdf_text"), "the PDF reader reads a page too");
});

Deno.test("every reader that hands back a page counts as a page read, full_page included", () => {
  // A reader missing from this set is a read the guard cannot see: the turn opens the page and the
  // answer is then treated as one that never read anything. Take reading.full_page out of
  // PAGE_READ_TOOLS and this test is what turns red.
  assert(PAGE_READ_TOOLS.has("reading.full_page"), "the skill that returns the page's own text is not counted as a page read");
  assertEquals(pageReadOutcome([{ kind: "tool", tool: "reading.full_page", status: "completed" }]), { attempted: true, ok: true });
  assertEquals(pageReadOutcome([{ kind: "tool", tool: "reading.full_page", status: "failed" }]), { attempted: true, ok: false });
  assertEquals(
    pageReadOutcome([
      { kind: "tool", tool: "reading.full_page", status: "failed" },
      { kind: "tool", tool: "reading.full_page", status: "completed" },
    ]),
    { attempted: true, ok: true },
  );
});

Deno.test("a turn that read nothing keeps its answer, even when the message carries a link", () => {
  const card = "ساهم بلينك: https://github.com/example/repo\n\nمتأكد إنك عايزني أكمّل؟";
  const read = pageReadOutcome([{ kind: "tool", tool: "contributions.add", status: "requires_confirmation" }]);
  const guarded = guardPageClaims(card, { url: read.attempted ? URL_UNDER_TEST : null, readOk: read.ok, arabic: true });
  assertEquals(guarded, card);
});

Deno.test("a read that actually failed still replaces the answer", () => {
  const read = pageReadOutcome([{ kind: "tool", tool: "reading.link_summary", status: "failed" }]);
  const guarded = guardPageClaims("الرابط فيه خبر عن الإصدار الجديد.", {
    url: read.attempted ? URL_UNDER_TEST : null,
    readOk: read.ok,
    arabic: true,
  });
  assertEquals(guarded, pageReadFailedReply(URL_UNDER_TEST, true));
  assert(!guarded.includes("()"), guarded);
});

Deno.test("a read that worked leaves the answer alone", () => {
  const read = pageReadOutcome([{ kind: "tool", tool: "reading.link_summary", status: "completed" }]);
  const answer = "الرابط فيه خبر عن الإصدار الجديد.";
  assertEquals(guardPageClaims(answer, { url: read.attempted ? URL_UNDER_TEST : null, readOk: read.ok, arabic: true }), answer);
});

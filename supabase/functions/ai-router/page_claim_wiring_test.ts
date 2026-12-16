// Where the page-claim guard may run.
//
// The guard exists for one situation: this turn tried to read a page and the read failed, so any
// summary would have come from memory. On the plain-chat streaming path it was called with
// `readOk: false` as a constant - nothing on that path attempts a read - so the guard fired on a
// constant and replaced the whole answer with «مقدرتش أفتح الرابط» for any message that merely
// carried a link. A guard firing on a constant is how a correct answer becomes a sentence about a
// page nobody tried to open.
//
// The two call sites that remain are the two places a read can actually happen: the link route,
// where the read result decides the text, and the agent path, where the URL is passed only when a
// page-read step was attempted.
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { guardPageClaims } from "./agent/pre_route.ts";

const source = await Deno.readTextFile(new URL("./index.ts", import.meta.url));

Deno.test("no serve path fires the page-claim guard on a constant", () => {
  assertEquals(source.includes("readOk: false,"), false, "the guard is given readOk:false at a call site again");
  // One call site since 16 Dec: the link route left with the pre-route when the plain-chat switch was
  // removed, and the agent path is now the only place a page read can happen. The invariant is
  // unchanged and is the point of the test: the guard is never given a constant.
  const calls = (source.match(/guardPageClaims\(/g) ?? []).length;
  assertEquals(calls, 1, "a page-claim call site was added or removed without deciding what it knows about a read");
});

Deno.test("the agent path passes the url only when a read was attempted", () => {
  assertStringIncludes(source, "url: pageRead.attempted ? wantsLinkRead(latestUserMessage) : null");
});

Deno.test("with no url the guard leaves the answer exactly as it was", () => {
  const answer = "اعمل مسودة إيميل فيها اللينك ده https://example.com/a وقوللي رأيك";
  assertEquals(guardPageClaims(answer, { url: null, readOk: false, arabic: true }), answer);
});

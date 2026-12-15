// Where the page-claim guard may run.
//
// The guard exists for one situation: this turn tried to read a page and the read failed, so any
// summary would have come from memory. On the plain-chat streaming path it was called with
// `readOk: false` as a constant - nothing on that path attempts a read - so the guard fired on a
// constant and replaced the whole answer with «مقدرتش أفتح الرابط» for any message that merely
// carried a link. A guard firing on a constant is how a correct answer becomes a sentence about a
// page nobody tried to open.
//
// One call site remains, and it is the only place a read can actually happen: the agent path, where
// the URL is passed only when a page-read step was attempted. The other one was the deterministic
// link route, which fetched the page itself and decided the text from the result. That route left on
// 15 Dec with the rest of the pre-route: a page is read inside a family now, through the agent loop,
// so a call on any other path would be a guard on a path that never reads - the exact failure this
// file was written for. The count is one because one is honest, not because a call was removed.
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { guardPageClaims } from "./agent/pre_route.ts";

const source = await Deno.readTextFile(new URL("./index.ts", import.meta.url));

Deno.test("no serve path fires the page-claim guard on a constant", () => {
  assertEquals(source.includes("readOk: false,"), false, "the guard is given readOk:false at a call site again");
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

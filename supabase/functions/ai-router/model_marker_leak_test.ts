/**
 * A marker written for a model never reaches a person.
 *
 * Measured 17 Dec on v532: two of six drafts began with `[[suly-draft:v1]]`, the first line of the
 * draft instruction block (`_shared/draft_instruction.ts`). A person who copies that draft into an
 * email to his manager sends the tag with it.
 *
 * `_shared/served_answer.ts` already removes `[[suly-*]]` markers, and the streamed door passes
 * through it (sse_answer.ts -> finalizeReply -> serveAnswer). The router's JSON door stores `content`
 * itself and passed through nothing, so the marker came out there. Both doors now run the same
 * removal, and it takes the tag out of the line instead of the line out of the draft.
 */
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { stripModelMarkers } from "../_shared/served_answer.ts";

const ROUTER = await Deno.readTextFile(new URL("./index.ts", import.meta.url));

const DRAFT = "[[suly-draft:v1]]\nأستاذ محمد،\nبعد التحية، كنت عايز أطلب إجازة يوم الخميس.\nشكراً.";

Deno.test("the marker comes off and the draft stays whole", () => {
  const out = stripModelMarkers(DRAFT);
  assertEquals(out.includes("[[suly-draft:v1]]"), false, out);
  assert(out.startsWith("أستاذ محمد،"), `the draft lost its first line: ${out}`);
  assert(out.includes("كنت عايز أطلب إجازة يوم الخميس."), "the draft lost its body");
  assert(out.includes("شكراً."), "the draft lost its close");
});

Deno.test("a marker at the start of the first line leaves the words on that line", () => {
  const out = stripModelMarkers("[[suly-draft:v1]] أستاذ محمد، بعد التحية.");
  assertEquals(out, "أستاذ محمد، بعد التحية.");
});

Deno.test("an answer with no marker is returned exactly as it was written", () => {
  const plain = "المبلغ الإجمالي 51,300 جنيه وآخر ميعاد للسداد 20 ديسمبر 2026.";
  assertEquals(stripModelMarkers(plain), plain);
});

Deno.test("both router doors remove the marker before the text is stored", () => {
  const calls = ROUTER.split("stripModelMarkers(").length - 1;
  // One import is `{ stripModelMarkers }`, which the split above does not count; two calls are owed.
  assertEquals(calls, 2, `stripModelMarkers is called ${calls} times in index.ts`);
});

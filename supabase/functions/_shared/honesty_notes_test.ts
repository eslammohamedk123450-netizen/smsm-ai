import { assert } from "jsr:@std/assert";
import { EVIDENCE_TRUNCATED_NOTE, EVIDENCE_UNREADABLE_NOTE, REVIEW_UNAVAILABLE_NOTE } from "../ai-router/agent/evidence_state.ts";
import { hasPlumbing } from "./plumbing.ts";

Deno.test("our own honesty notes are not machinery, and survive the exit filter", () => {
  for (const note of [EVIDENCE_TRUNCATED_NOTE, EVIDENCE_UNREADABLE_NOTE, REVIEW_UNAVAILABLE_NOTE]) {
    assert(!hasPlumbing(note), `an honesty note must not trip our own filter: ${note}`);
  }
});

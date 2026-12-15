import { assert } from "jsr:@std/assert";
import { REVIEW_UNAVAILABLE_NOTE } from "../ai-router/agent/evidence_state.ts";
import { hasPlumbing } from "./plumbing.ts";

// One sentence reaches a person now: that the answer was not independently reviewed. It is ours, so it
// must survive the exit filter that keeps our machinery out of her mouth. The other two notes that used
// to sit beside it are gone - a read that did not land is fixed at the record, and a result that was cut
// is a fact for the prompt - and there is nothing here for them to be asserted about.
Deno.test("the one honesty note that reaches a person is not machinery, and survives the exit filter", () => {
  assert(!hasPlumbing(REVIEW_UNAVAILABLE_NOTE), `an honesty note must not trip our own filter: ${REVIEW_UNAVAILABLE_NOTE}`);
});

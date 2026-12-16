// supabase/functions/_shared/company_answer_test.ts
//
// Two things must both be true after the trade name left the prompt, and only testing one of them
// would trade a wrong answer for silence:
//   1. no prompt block carries the Latin trade name or the record, so a model cannot read it out;
//   2. «مين صاحب سولي» still has a correct answer through the reference library, and «إمتى اتأسست»
//      still has the year.
//
// Written against 16 Dec: a new account asked «مين صاحب سولي؟ وإيه هي سولي بالظبط؟» and agnes-3.0-flash
// answered «سولي دي شركة Suly Technologies، ومؤسسها إسلام محمد البدوي، واتأسست سنة 2025» - the Latin
// trade name, the founder's three names and the year, none of which the reference library says.

import { PRUNED_FACTS, PRUNED_IDENTITY, buildPrunedSystemPrompt } from "./pruned_prompt.ts";
import { referenceAnswer } from "./reference_library.ts";

function check(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const LATIN = "Suly Technologies";
const TRIPLE = "إسلام محمد البدوي";

Deno.test("no pruned prompt block carries the Latin trade name or the founder's record", () => {
  const prompt = buildPrunedSystemPrompt();
  check(!prompt.includes(LATIN), "the pruned prompt still carries the Latin trade name");
  check(!prompt.includes(TRIPLE), "the pruned prompt still carries the founder's three names");
  check(!PRUNED_IDENTITY.includes(LATIN), "the identity block still names the company in Latin");
  check(!PRUNED_FACTS.includes(LATIN), "the comparison facts still carry the company bullet in Latin");
});

Deno.test("the company question still has an answer, and it is the right one", () => {
  const answer = referenceAnswer("مين صاحب سولي؟ وإيه هي سولي بالظبط؟");
  check(answer.matched, "the library found nothing for the company question");
  check(answer.text.includes("سولي"), "the company entry does not name the company in Arabic");
  check(!answer.text.includes(LATIN), "the library answer carries the Latin trade name");
  check(!answer.text.includes(TRIPLE), "the library answer carries the founder's three names");
  check(answer.ids.includes("founder"), `the founder entry did not match: ${answer.ids.join(",")}`);
});

Deno.test("the founding year is reachable when it is asked for, and not volunteered", () => {
  const asked = referenceAnswer("إمتى اتأسست سولي؟");
  check(asked.matched && asked.text.includes("2025"), "the year is not reachable by asking for it");
  const companyOnly = referenceAnswer("إيه هي سولي؟");
  check(!companyOnly.text.includes("2025"), "the year rides along with the company entry again");
});

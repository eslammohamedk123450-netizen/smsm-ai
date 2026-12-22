// supabase/functions/_shared/review_completeness.ts
//
// The reviewer's first question is not "is the reply right". It is "is everything the person asked for
// in it".
//
// Measured 21 Dec on v679, request `ade24bad`: «شوف مواعيدي بكرة الصبح وقوللي الدولار بكام النهاردة»
// came back with the dollar and no appointments at all, and the reviewer answered
// `{"verdict":"approved","feedback":"Answer correctly uses calendar and weather data"}`. The sentence
// was true about the part that was answered, which is exactly why it passed: a judge asked whether
// the reply is right reads a correct half as correct. The question that catches a dropped half is a
// different one - did the reply answer everything that was asked - and it has to be asked by name,
// because a reviewer that is not told to look for a missing item does not look for one.
//
// The reviewer already receives the original request beside the draft, so this needs no new input: the
// request is in front of it, and the instruction below turns it into a checklist instead of context.
//
// Why a line in `feedback` and not a field in the verdict: the schema is strict (`verdict` and
// `feedback`, both required, no additional properties), and a required field a model may omit would
// turn approvals into invalid verdicts - which the turn reads as "nobody judged this". A line at the
// start of the feedback cannot break the shape, and it travels: the repair step is handed the same
// feedback, so the dropped item reaches the writer that can answer it.

/**
 * What the reviewer is told, appended to its system message.
 *
 * Written as one question and one output shape, because a reviewer given a rubric to weigh answers
 * with a verdict, and a reviewer given a question answers it.
 *
 * The last sentence names where the answer comes from, and it is the one that closed the hole the
 * reviewer measured on 22 Dec: a draft that says it could not reach a part, on an account that is
 * connected, with no tool row anywhere in the evidence. The evidence is the reference, so a part with
 * no row is missing whatever the draft says about it; and a part with a row that says the tool refused
 * or the account is not connected is not missing, because that is the true answer and asking for the
 * link is the right thing to say. Both directions matter - without the second, every "I could not"
 * would be a dropped item and the honest ending would be rewritten for being right.
 */
export const COMPLETENESS_RULE = "Before anything else, answer one question: does the draft answer everything the original request asked for? Read the request as a list - one item per thing asked - and check each item against the draft. A draft that answers one item and drops another is not approved, however correct the item it answered is: verdict retry, and the feedback begins with one line per dropped item, exactly `missing: <the thing the person asked for, in their own words>`, then the rest of the reason. A draft that answers every item has no `missing:` line. Two cases are not a dropped item, and the difference is in what the draft itself says. A part the draft says it could not do because a tool or an account was not available is not missing: the reply is complete about everything it could reach, and if it names the missing connection and what the person has to do about it, there is no `missing:` line for that part. A part the draft leaves out and then asks the person for - details it could have asked a tool for, or an answer a tool on the surface would have given - is missing, unless the draft also says that tool refused or that the account is not connected. The test is what the draft says about the tool, not whether the reply asks the person something. Measured 21 Dec, request ade24bad: «شوف مواعيدي بكرة الصبح وقوللي الدولار بكام النهاردة» came back with the dollar and no appointments, and the verdict was approved with \"Answer correctly uses calendar and weather data\" - the reply was right about what it answered and still did not answer the question. The verdict comes from the Tool evidence, not from what the draft says: when the evidence holds a row for the tool that serves that part and the row says the tool refused or the account is not connected, that part is not missing; when the evidence holds no row for that part, or the tool returned data and the draft did not answer it, that part is missing - even when the draft says it could not.";

/** The code a turn is filed under when the reply left part of the request unanswered. */
export const INCOMPLETE_ANSWER_CODE = "incomplete_answer";

/**
 * The items the reviewer named as dropped, in the order it named them.
 *
 * Only a line that starts with `missing:` counts, with a bullet or emphasis in front of it allowed.
 * The word inside a sentence is prose about the request, not a finding, and reading it as one would
 * withhold replies the reviewer approved in plain words.
 */
export function missingItemsIn(feedback: string): string[] {
  const items: string[] = [];
  for (const rawLine of String(feedback ?? "").split(/\r?\n/)) {
    const line = rawLine.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").replace(/^\s*\*+/, "").trim();
    const match = line.match(/^missing\s*[:：]\s*(.+)$/i);
    if (!match) continue;
    for (const part of match[1].split(";")) {
      const item = part.replace(/^\s*\*+|\*+\s*$/g, "").replace(/^["'«»`]+|["'«»`]+$/g, "").replace(/[.،,]\s*$/, "").trim();
      if (item.length < 2) continue;
      items.push(item.slice(0, 160));
    }
  }
  // One item named twice is one item: the repair step would otherwise read the same gap twice and
  // spend two sentences on it.
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const item of items) {
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }
  return unique.slice(0, 6);
}

/**
 * The verdict after the completeness question is asked.
 *
 * An approval that names a dropped item is not an approval. The reviewer wrote the finding itself, so
 * the turn does not need a second opinion to act on it; it reads the finding and treats the verdict as
 * the retry the finding implies. Nothing else changes: a retry stays a retry, and a rejection stays a
 * rejection.
 */
export function verdictAfterCompleteness(
  verdict: "approved" | "retry" | "rejected",
  missing: string[],
): "approved" | "retry" | "rejected" {
  if (missing.length === 0) return verdict;
  return verdict === "approved" ? "retry" : verdict;
}

/** The reason code for this turn, or null when the reply answered everything that was asked. */
export function incompleteAnswerCode(missing: string[]): string | null {
  return missing.length > 0 ? INCOMPLETE_ANSWER_CODE : null;
}

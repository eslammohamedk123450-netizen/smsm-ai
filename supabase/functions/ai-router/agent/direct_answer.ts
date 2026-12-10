// The answer a turn gives when the planner could not decide.
//
// A planner that cannot produce a valid decision has told us nothing about the question, so the
// turn must still answer it: one model call, no tools, plain Egyptian. When the question needed a
// live source the answer says so in one sentence instead of pretending, and it never mentions
// planning, models, quotas or any other internal machinery - the person asked about the news, not
// about our plumbing.

export interface DirectAnswerInput {
  /** What he asked, verbatim. */
  request: string;
  /** True when the turn would have used a live source: the answer must say it could not check. */
  needsLiveFacts: boolean;
}

/** The instruction the direct answer is written under. Kept pure so it can be tested. */
export function directAnswerPrompt(input: DirectAnswerInput): string {
  const lines = [
    "Answer the user's question yourself, now, in Egyptian Arabic.",
    "You have no tools this turn: do not claim you searched, opened, read or checked anything.",
    "Never mention planning, models, providers, quotas, attempts or any internal system.",
    "One short paragraph, or at most three short lines. No preamble and no apology paragraph.",
  ];
  if (input.needsLiveFacts) {
    lines.push(
      "This question is about something current, and you could not check live sources this time. Say that in one plain sentence first, then give the best general answer you can without inventing specifics: no invented dates, numbers, names or links.",
    );
  }
  return lines.join("\n");
}

/** The messages for the fallback call. */
export function directAnswerMessages(input: DirectAnswerInput): Array<{ role: "system" | "user"; content: string }> {
  return [
    { role: "system", content: directAnswerPrompt(input) },
    { role: "user", content: input.request.trim() },
  ];
}

/**
 * True when the direct answer has to admit it could not check live sources. The router already
 * knows this from the same gate that decides whether a turn searches at all.
 */
export function directAnswerNeedsLiveNote(needsLiveFacts: boolean): boolean {
  return needsLiveFacts === true;
}

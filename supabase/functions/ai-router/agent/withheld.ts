// supabase/functions/ai-router/agent/withheld.ts
//
// An answer the loop decided not to send, and the two decisions that kept going wrong about it.
//
// Two stages can withhold a draft: the reviewer, when the draft fails its check, and the figure guard,
// when the number the draft states appears in none of the rows the search returned. Both used to end
// the turn without saying why, so the envelope carried no reason code and a client rendering failure
// had nothing to choose a sentence with.
//
// The second decision is the one the live dollar turn got wrong. The reviewer rejected a draft that
// said "1 USD = 1 EGP" against evidence that said 54.05, and named the error in its feedback; the loop
// treated that rejection as final, so the bounded revision it already owns was never spent and the
// turn ended as a failure with the reviewer's fix sitting unread.

import { questionTopic } from "../../_shared/question_topic.ts";

/**
 * What the person reads when the loop withholds its own draft.
 *
 * One sentence for both stages, because the story is the same one: the loop had an answer and did not
 * trust it enough to send it. It is not the service-pressure sentence. On the live dollar turn the
 * reviewer worked, the model answered twice and nothing was under pressure, so telling the person to
 * try again in a moment named the wrong cause and invited a retry that would fail the same way.
 *
 * The sentence names no stage, no model, no count and no code; it promises no time and no fix; and it
 * blames neither the person nor their connection.
 */
export const WITHHELD_TEXT = "مش هبعتلك إجابة مش متأكد منها. جرّب تسأل بطريقة تانية.";

/**
 * The one line a turn says when its own draft denied evidence the turn already held, twice.
 *
 * The paragraph above explains the turn; this one only refuses the claim. The owner's rule, 15 Dec:
 * nothing of ours speaks in her place for two clauses about our own gate. One sentence, then stop.
 */
export const WITHHELD_EVIDENCE_TEXT = "مش هبعتلك رقم مش متأكد منه.";

/**
 * The line for a turn whose draft denied evidence it already held - chosen by the question.
 *
 * Measured 20 Dec: an email-draft request ran gmail.search, the tool returned an error, and the person
 * read «مش هبعتلك رقم مش متأكد منه» - a sentence about a number, on a turn that asked for a draft. The
 * line above answers a question whose answer is a number; every other question gets the one that names
 * no topic. Same rule as the withheld line and the live-source sentence, and the same classification,
 * so the three cannot disagree about what a question is about.
 */
export function withheldEvidenceText(question: string): string {
  return questionTopic(question) === "price" ? WITHHELD_EVIDENCE_TEXT : WITHHELD_TEXT;
}

/**
 * How long a turn may already have run and still be given the second call the evidence-denial gate
 * asks for. The budget is time, not draft length: a short draft is a symptom, and what decides whether
 * a second call is worth making is how long he has already waited. Past this, he gets the one line
 * above instead of a longer wait for a maybe.
 */
export const EVIDENCE_RETRY_BUDGET_MS = 30_000;

/** The decision the gate makes before it spends a second call, kept out of the request handler so a
 * guard can hold it: inside the budget, with evidence to quote and a model to ask. */
export function shouldRetryDeniedEvidence(input: { elapsedMs: number; quotedEvidenceChars: number; poolsAvailable: number }): boolean {
  if (!Number.isFinite(input.elapsedMs) || input.elapsedMs < 0) return false;
  if (input.elapsedMs > EVIDENCE_RETRY_BUDGET_MS) return false;
  if (input.quotedEvidenceChars < 3) return false;
  return input.poolsAvailable > 0;
}

/**
 * The retry's two messages. The evidence is quoted as the turn received it and nothing else is added:
 * the first draft denied it, and an instruction to use it would be the same nudge that failed the first
 * time. The draft itself is deliberately absent - handing it back invites the same sentence again.
 */
export function evidenceRetryMessages(request: string, quotedEvidence: string): Array<{ role: "system" | "user"; content: string }> {
  return [
    { role: "system", content: "Return only the final answer in the user's language. Do not invent facts or perform new actions." },
    { role: "user", content: `Request:\n${request}\n\nTool results from this turn:\n${quotedEvidence}` },
  ];
}

/**
 * The reason code each stage reports, and the sentence comes from that code rather than from here.
 *
 * Two codes rather than one because the log's cause has to be true: a reviewer rejection and an
 * unsupported figure are different events, and `suly_turn_failures` is read to answer "what happened".
 * The person's story is decided in `_shared/turn_failure.ts`, where the wording lane maps a code to
 * its words, so both codes can speak the same sentence without the record losing which one happened.
 */
export const WITHHELD_CODES = {
  reviewer: "review_rejected",
  figure_guard: "figure_unsupported",
  evidence_denial: "answer_denied_held_evidence",
  // Its own code, because its cause is its own: the draft was well formed, faithful to the evidence
  // and carried an identifier anyway. Filing that under the reviewer's code would say a model refused
  // a draft it had just approved.
  content_guard: "answer_leaked_identifier",
  // Its own code, because its cause is its own: the reviewer did not refuse the draft, it named a
  // defect and asked for a rewrite, and the defect could not be cut out of it. Filing that under the
  // reviewer's code would say a model rejected a draft it only asked to have rewritten.
  reviewer_retry: "review_retry_unrepairable",
  // Its own code, because its cause is its own: the reviewer approved, the claim guard found a
  // sentence with no trace behind it, and stripping that sentence left nothing to serve. Measured
  // 19 Dec 11:19Z (request 5ba2dd13): verdict approved with no feedback, the claim stripped, the
  // remaining 54 characters withheld, and the row filed as review_rejected - a row that said a model
  // refused a draft it had just approved. The row is read to answer "what happened", so it may not
  // borrow another stage's name.
  claim_stripped: "claim_stripped_unrepaired",
  // Its own code, because its cause is its own: the reply was not wrong, it was short. The reviewer
  // named something the request asked for that the draft did not answer, and that finding is not the
  // same event as a draft that could not be stood behind. Measured 21 Dec, `ade24bad`: the appointments
  // were dropped, the reply carried the dollar, and the reviewer approved it - filing that under
  // review_rejected would say a model refused a reply it had just approved.
  incomplete: "incomplete_answer",
} as const;

export type WithheldBy = "reviewer" | "reviewer_retry" | "figure_guard" | "evidence_denial" | "content_guard" | "claim_stripped" | "incomplete" | null;

/** The reason code for the stage that withheld the answer. */
export function withheldCode(by: Exclude<WithheldBy, null>): string {
  return WITHHELD_CODES[by];
}

/**
 * The reason code for a withholding the claim guard caused.
 *
 * The reviewer's verdict is forced to `rejected` when a claim has no trace, so the rejected branch
 * sees two different events under one name. `claimsEmptied` says which one this is: the claim took
 * the whole reply, so nothing was left to serve. Kept here as a function so a test can feed the
 * decision and read the code, instead of the answer being buried in the handler.
 */
export function withheldCodeFor(by: Exclude<WithheldBy, null>, claimsEmptied: boolean): string {
  return by === "reviewer" && claimsEmptied ? WITHHELD_CODES.claim_stripped : withheldCode(by);
}

export type ReviewRevisionInput = {
  verdict: "approved" | "retry" | "rejected";
  /** True when this turn has not spent its one revision yet. */
  revisionUnspent: boolean;
  /** The reviewer's own sentence, which the rewrite carries verbatim. */
  feedback: string;
};

/**
 * Whether the loop should spend its bounded revision instead of ending the turn.
 *
 * "retry" is a request to revise. A "rejected" verdict that came with a sentence is the same request
 * about a worse draft, and it is the case that most needs the rewrite: the reviewer named the defect
 * and the evidence already holds the fix. A rejection with nothing named, or with the revision already
 * spent, stays final, so a reviewer cannot spend the turn any more than it could before.
 */
export function shouldReviseAfterReview(input: ReviewRevisionInput): boolean {
  if (input.verdict === "approved") return false;
  if (input.verdict === "retry") return true;
  return input.revisionUnspent && input.feedback.trim().length > 0;
}

export type TurnStatusInput = {
  withheldBy: WithheldBy;
  /** The loop's own status, e.g. completed or needs_confirmation. */
  loopStatus: string;
  cancelled: boolean;
  /** The failure reason the loop itself recorded, if any. */
  failureReason: string | null;
};

/**
 * The status fields the turn reports, so the client is not told two things at once.
 *
 * Before this, a rejected answer was written to the workspace and the task ledger as failed while the
 * response envelope said the turn completed, and the envelope carried no reason code at all. Whichever
 * of the two the client read, the other was false.
 */
export function turnStatusFields(
  input: TurnStatusInput,
): { agent_status: string; agent_failure_reason: string | null; withheld_by: WithheldBy } {
  if (input.cancelled) {
    return { agent_status: "cancelled", agent_failure_reason: input.failureReason, withheld_by: input.withheldBy };
  }
  if (input.withheldBy) {
    return { agent_status: "failed", agent_failure_reason: withheldCode(input.withheldBy), withheld_by: input.withheldBy };
  }
  return { agent_status: input.loopStatus, agent_failure_reason: input.failureReason, withheld_by: null };
}

export type ReviewRecordInput = {
  /** Whether a reviewer model actually produced the verdict this turn acted on. */
  reviewerAnswered: boolean;
  /** How many reviewer candidates the turn could have called at all. Zero is its own defect. */
  candidatesAvailable?: number;
  /** How many candidates answered in prose instead of the required verdict. */
  invalidVerdicts?: number;
  /**
   * Why the turn decided not to ask a reviewer at all, or null when it did ask. A skip is a decision,
   * not a silence, and writing it down as a silence is what made a live turn fail on 14 Dec with "one
   * candidate, zero attempts" when the reviewer had simply not been called. Two skips need two
   * reasons: an answer built from the connector's rows, and a freshness retry that is about to run.
   */
  skippedBecause?: "answer_is_rows" | "freshness_retry" | null;  /**
   * How many calls were made, and how many candidates were passed over because they planned this turn.
   *
   * Without these, `attempts=0` reads as one thing when it is two: a pool that could not start, and a
   * pool whose only member was the planner. Measured 21 Dec: every `attempts=0` row that day had one
   * candidate and that candidate was the planner, and the cause row called it `reviewer_no_verdict`.
   */
  attempts?: number;
  skippedSelf?: number;
};

/**
 * What the review stage may write down, and whether the person is told it went unreviewed.
 *
 * The row used to be written on every path inside the review block, and `reviewVerdict` starts at
 * "approved", so a turn where no reviewer answered still left an approved row behind while the answer
 * told the person it had not been reviewed. The database and the sentence disagreed, and the database
 * was the one that was wrong: no model approved anything.
 */
export type ReviewRecordResult = {
  recordReview: boolean;
  taskStatus: "completed" | "failed";
  unreviewed: boolean;
  /**
   * Why no verdict exists, for the cause row. Null when one does.
   *
   * "No reviewer answered" has two causes that need different fixes: a pool with nothing in it,
   * which is a lane defect, and a pool that answered nothing usable, which is a provider defect.
   * Leaving both as a silent null is what let a whole lane run unreviewed for three turns with no
   * row anywhere saying so.
   */
  reason:
    | "reviewer_unavailable"
    | "reviewer_no_verdict"
    | "reviewer_invalid_verdict"
    // The pool existed and every candidate in it planned this turn, so no call was made. Its own
    // reason because it is a different fact from a pool that could not start: the fix is a second
    // reviewer in the route, not a key or a timeout.
    | "reviewer_skipped_self"
    | "review_skipped_answer_is_rows"
    | "review_skipped_freshness_retry"
    | null;
};

export type ReviewSkipInput = {
  /** The loop's own verdict on the turn. A failed turn is never a candidate for a skip. */
  loopStatus: string;
  /** The composer built the answer out of the connector's rows. */
  answerIsTheRows: boolean;
  /** A freshness retry is about to run, so this pass will not be the one served. */
  freshnessPreRetry: boolean;
};

/**
 * Whether this pass may skip the reviewer, and why.
 *
 * 14 Dec: a live turn failed with "one candidate, zero attempts" because the skip was taken on a turn
 * that had failed - a failure wearing a completed label, which is the shape of bug this whole area
 * exists to prevent. The skip is only available when the turn did not fail, and that condition lives
 * here rather than in the caller so the next person to widen the review block inherits it.
 */
export function reviewSkipReason(input: ReviewSkipInput): "answer_is_rows" | "freshness_retry" | null {
  if (input.loopStatus === "failed") return null;
  if (input.answerIsTheRows) return "answer_is_rows";
  if (input.freshnessPreRetry) return "freshness_retry";
  return null;
}

export function reviewRecord(input: ReviewRecordInput): ReviewRecordResult {
  if (input.reviewerAnswered) return { recordReview: true, taskStatus: "completed", unreviewed: false, reason: null };
  const available = Math.max(0, Math.floor(input.candidatesAvailable ?? 1));
  const invalid = Math.max(0, Math.floor(input.invalidVerdicts ?? 0));
  // A turn that chose not to ask is not a turn whose reviewer stayed silent. It keeps the unreviewed
  // caveat, because nobody read the draft, but it is not a failure and it says what it is: the answer
  // was built from the rows the connector returned, and a reviewer on that would add seconds and no
  // evidence.
  if (input.skippedBecause) {
    return {
      recordReview: false,
      taskStatus: "completed",
      unreviewed: true,
      reason: input.skippedBecause === "answer_is_rows" ? "review_skipped_answer_is_rows" : "review_skipped_freshness_retry",
    };
  }
  return {
    recordReview: false,
    taskStatus: "failed",
    unreviewed: true,
    // Three causes that need three different fixes, and tonight showed how easily one reads as
    // another: no reviewer in the pool at all, a pool that was asked and answered nothing usable, and
    // candidates that answered in prose instead of the required verdict. The last one is a model
    // replying to the request rather than judging the draft, and it must not hide inside "no verdict".
    reason: available === 0
      ? "reviewer_unavailable"
      : invalid > 0 ? "reviewer_invalid_verdict"
      : Math.max(0, Math.floor(input.attempts ?? 1)) === 0 && Math.max(0, Math.floor(input.skippedSelf ?? 0)) > 0
        ? "reviewer_skipped_self"
        : "reviewer_no_verdict",
  };
}

/**
 * Does this answer deny data a tool actually returned in this turn?
 *
 * The turn that named this: vault.list returned thirty-five secrets, the planner's next call died on
 * a closed stream, the fallback answered blind, and the person read that it could not see the vault.
 * The reviewer approved it. A sentence that denies something the same turn just fetched is a
 * contradiction, and no gate may serve it.
 *
 * The scoping is the whole point: a denial of something the tool did not return is a true sentence.
 * A turn where vault.list returned the vault and the answer says it cannot reach the calendar is
 * correct and must be served, so the denied object is matched against what the returned data covers,
 * never against the bare fact that some tool ran.
 */
const DENIED_OBJECTS: Array<{ key: string; pattern: RegExp; tools: RegExp }> = [
  { key: "vault", pattern: /خزنة|خزنت|الأسرار|أسرار|مفاتيح|vault|secrets?|keys?/iu, tools: /^vault\./i },
  { key: "calendar", pattern: /تقويم|مواعيد|أجندة|اجندة|calendar|events?/iu, tools: /calendar/i },
  { key: "mail", pattern: /إيميل|ايميل|بريد|وارد|inbox|e-?mail|gmail/iu, tools: /(gmail|mail)/i },
  { key: "files", pattern: /ملفات|ملف|درايف|drive|files?|documents?/iu, tools: /(drive|document|file)/i },
  { key: "web", pattern: /النت|الإنترنت|الانترنت|نتائج|بحث|web|search|sources?/iu, tools: /^web\./i },
];

/** The denial itself, in the two languages a draft comes back in. */
const DENIAL_MARKERS: RegExp[] = [
  // No word-boundary escape here: \b is defined on ASCII word characters, so in Arabic it matches
  // nowhere, and the sentence that started this gate ("ما أقدرش أشوف") slipped straight through.
  /(?:ما|مش|لا)\s*(?:عنديش|عندي|قادر|قادرة|أقدر|اقدر|أقدرش|اقدرش|أستطيع|استطيع|يمكنني|بقدر)/gu,
  /(?:can\s*not|cannot|can't|don't\s*have|do\s*not\s*have|no\s+access|unable\s+to\s+(?:access|see|reach))/giu,
];

/**
 * The account-state denial: a reply saying an app is not connected after a tool returned that app's
 * data in the same turn.
 *
 * The row that named it, 15 Dec 04:42:38: `capability.open` completed, `calendar.list_events`
 * completed, and the answer still read «ما قدرتش أشوف مواعيد بكره — حساب جوجل كالندر مش مربوط لسه.
 * اربطه من صفحة الربط». A tool result the reply contradicts is worse than a state that was never
 * read: it means the answer was not built from the tool at all, and the connect link sends the person
 * to fix an account that is already connected.
 */
const ACCOUNT_STATE_DENIAL = /(?:مش|غير|ما)\s*(?:مربوط|مربوطة|موصول|موصولة|متصل|متصلة)|(?:not|isn't|is\s+not)\s*(?:connected|linked)/iu;

/**
 * Whether this result says the account was not connected.
 *
 * The flag is the skill's own refusal code carried onto the entry (`markUnconnected`). The serialized
 * record carries the same field for a caller that holds only text. Neither reads the sentence: the
 * earlier attempt matched prose, and the prose it matched («مش مربوط») is not the prose the families
 * write («محتاج أربط ... بتاعك الأول»), so it could not fire on the one case it existed for.
 */
function markedUnconnected(entry: { tool: string; result: string; unconnected?: boolean }): boolean {
  if (entry.unconnected === true) return true;
  const text = entry.result.trim();
  if (!text.startsWith("{")) return false;
  try {
    return (JSON.parse(text) as { unconnected?: unknown }).unconnected === true;
  } catch {
    return false;
  }
}

export function deniesHeldEvidence(
  content: string,
  toolResults: Array<{ tool: string; result: string; unconnected?: boolean }>,
  /**
   * The account's own state, when the caller has it.
   *
   * A sentence that says the account is not connected reports a state; it denies the evidence only
   * when the state says the opposite. Measured 21 Dec: «الحساب لسه مش مربوط» was withheld as
   * `evidence_denial` on a turn where the account genuinely was not connected, and the person got a
   * refusal instead of the connect link that would have fixed it. When the caller says nothing the old
   * behaviour stands - silence is not a statement that the account is connected.
   */
  accountState?: { connected: boolean },
): boolean {
  const all = (toolResults ?? []).filter((entry) => entry && typeof entry.result === "string" && entry.result.trim().length > 0);
  // A result the skill itself marked as "not connected" returned no data - it reported that there is
  // none - so it is not coverage, and a draft that says so is telling the truth. The marker is the
  // skill's own refusal code, not a phrase: measured 21 Dec by the reviewer, the prose filter looked
  // for «مش مربوط» while every family actually answers «محتاج أربط ... بتاعك الأول»
  // (skills/families/drive.ts:30, calendar.ts:43), so it could not fire on the case it existed for.
  // Only when the caller knows the account is not connected: an entry the skill marked as "not
  // connected" returned no data, so it is not coverage and a draft that says so is telling the truth.
  // With no state the old behaviour stands - silence is not a statement that the account is missing.
  const results = accountState && accountState.connected === false
    ? all.filter((entry) => !markedUnconnected(entry))
    : all;
  if (results.length === 0) return false;
  const text = String(content ?? "").replace(/\u200f|\u200e/g, "");
  // What the returned data actually covers: the tool's own family, and anything its text names.
  const covers = (object: { key: string; pattern: RegExp; tools: RegExp }): boolean => results.some((entry) =>
    object.tools.test(entry.tool) || object.pattern.test(entry.result.slice(0, 4000)));
  for (const marker of DENIAL_MARKERS) {
    marker.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = marker.exec(text)) !== null) {
      // The denied object is what the sentence says next, not every noun in the paragraph.
      const clause = text.slice(match.index, match.index + 80);
      for (const object of DENIED_OBJECTS) {
        if (!object.pattern.test(clause)) continue;
        if (covers(object)) return true;
      }
    }
  }
  // A connected account the same turn already read: the reply may not say the opposite, and a connect
  // offer on it is the most expensive kind of wrong because it sends him to fix what is not broken.
  if (ACCOUNT_STATE_DENIAL.test(text) && (accountState ? accountState.connected === true : true)) {
    for (const object of DENIED_OBJECTS) {
      if (!object.pattern.test(text)) continue;
      if (covers(object)) return true;
    }
  }
  return false;
}

/**
 * The sentences that deny evidence the turn already holds, taken out one at a time.
 *
 * Measured 20 Dec, `572e381d` on v619: the reviewer read the draft and answered `approved`, and the
 * evidence-denial gate that runs after it replaced the whole reply with one line. A gate that protects
 * against a false claim about the evidence is not a gate against the reply: the claim lives in a
 * sentence, so the sentence is what goes. What stands after the removal is served; a reply that was
 * only the denial has nothing left to stand, and that case still withholds.
 *
 * The same predicate decides, sentence by sentence, so this cannot drift from the whole-text check.
 */
export function stripDenyingSentences(
  content: string,
  toolResults: Array<{ tool: string; result: string }>,
): { text: string; removed: number } {
  const sentences = String(content ?? "")
    .split(/(?<=[.!?؟\n])\s+/u)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
  const kept = sentences.filter((sentence) => !deniesHeldEvidence(sentence, toolResults));
  return { text: kept.join(" ").trim(), removed: sentences.length - kept.length };
}

/**
 * Whether a reviewer actually read this draft and approved it.
 *
 * Three facts, and the gate that reads them needs all three: the verdict in hand is `approved`, a
 * verdict was parsed out of a reviewer's answer, and a reviewer was used. `reviewVerdict` is declared
 * as `"approved"` because that is what a turn with no review at all looks like - the freshness gate
 * approves drafts without any reviewer model - so the verdict alone cannot say a reviewer approved
 * anything. A row that claims an approval it did not have is the same defect as a row that claims a
 * repair it did not make.
 */
export function reviewerApprovedTheDraft(input: {
  verdict: "approved" | "retry" | "rejected";
  verdictParsed: boolean;
  reviewerUsed: boolean;
}): boolean {
  return input.verdict === "approved" && input.verdictParsed && input.reviewerUsed;
}

/**
 * What the review columns may say about this turn.
 *
 * Measured 20 Dec, `339338a8`: `review_verdict: approved` on a row whose `reviewer_model_id` was null
 * and whose feedback was empty - no reviewer model answered, and the row reported a judgement nobody
 * made. `reviewVerdict` is declared as `approved` because that is what a turn with no review looks
 * like, so it is only a verdict when one was parsed out of a reviewer's answer.
 *
 * The state names which kind of "no verdict" it was, because they need different fixes: a pool that
 * was asked and gave nothing usable, or a review that never ran at all.
 */
export function reviewVerdictRow(input: {
  verdictParsed: boolean;
  verdict: "approved" | "retry" | "rejected";
  candidatesTried: number;
  /**
   * What the one repair step did with a refusal. The reviewer's verdict stays the verdict - it did say
   * `rejected` - and the state says what happened after it, because a row reading `rejected` over an
   * answer that was repaired and served is a row about a turn that did not happen. Measured 20 Dec,
   * `5bcb7ea9`: rejected, repaired, served, and the row said rejected.
   */
  repairOutcome?: "none" | "served" | "refused";
}): { review_verdict: "approved" | "retry" | "rejected" | null; review_state: string } {
  if (input.verdictParsed) {
    const repaired = input.verdict === "rejected" && input.repairOutcome && input.repairOutcome !== "none";
    if (repaired) {
      return {
        review_verdict: input.verdict,
        review_state: input.repairOutcome === "served" ? "rejected_repaired" : "rejected_repaired_refused",
      };
    }
    return { review_verdict: input.verdict, review_state: input.verdict };
  }
  const tried = Number.isFinite(input.candidatesTried) ? Math.max(0, Math.floor(input.candidatesTried)) : 0;
  return { review_verdict: null, review_state: tried > 0 ? "review_unavailable" : "review_not_run" };
}

/**
 * A verdict that says the opposite of its own words.
 *
 * Measured 20 Dec, `37f3d1b3` on v633: `review_verdict: rejected` with the feedback "The answer
 * correctly explains the lack of email-sending capability, provides a suitable email draft, and does
 * not expose any private data." The verdict withheld a sound reply, and every `rejected` row that day
 * became less trustworthy because of it. A verdict that contradicts the sentence it came with is not a
 * verdict: the reviewer answered nothing usable, and the row says so.
 *
 * Counted over the twenty turns before it: one of twenty, so an exception rather than the pattern - and
 * an exception is still enough to withhold a good answer.
 */
const APPROVING_FEEDBACK = /correctly|appropriate|suitable|does not (?:invent|expose|contain)|fulfills|fulfils|matches|no policy violations/iu;
const NAMES_AN_INSTRUCTION = /\bshould\b|\bmust\b|\bremove\b|\binstead\b|asks the user|is missing|incorrect|fails to|do not (?:ask|request|invent|claim)/iu;
/**
 * "It is right, but ..." is the most common shape of a precise rejection, not a contradiction.
 *
 * Measured 20 Dec by the reviewer on v634: three of six drafts - a price from another market, a source
 * that does not exist, a stale date - were served as approved because the feedback praised the answer
 * first and the instruction was phrased as a defect rather than an order. A guard that reads shape
 * instead of meaning catches the good rejection and the bad one with the same efficiency.
 */
// Arabic is not made of word characters, so `\b` never fires beside it: the v635 pattern carried
// `بس\b` and could not match the most common Arabic contrast there is. Boundaries are written out.
const AR = "\u0621-\u064A";
const CONTRASTS = new RegExp(
  [
    "\\bbut\\b", "\\bhowever\\b", "\\bexcept\\b", "\\balthough\\b", "\\bwhile\\b",
    `(?<![${AR}])بس(?![${AR}])`, `(?<![${AR}])لكن`, "بس ان", "ما عدا", "يعيب", "غلط",
    "مش مضبوط", "مش موجود", "من سوق", "قديم", "\u0645\u0634 \u0645\u062a\u0623\u0643\u062f", "\\bwrong\\b", "\\bstale\\b",
  ].join("|"),
  "iu",
);

/**
 * Whether an objection names something wrong.
 *
 * A contradiction between the verdict and its sentence comes in two shapes, and they cost different
 * things. "It is right, but the date is from another market" names a defect: the repair has an
 * objection to work on. "The answer correctly explains the lack of email-sending capability, provides
 * a suitable email draft, and does not expose any private data" names nothing: there is nothing to
 * repair, and spending a planner step on it is the cost the owner called out on 20 Dec. That shape
 * is withheld or served as review_unavailable, never sent to repair.
 */
export function feedbackNamesADefect(feedback: string): boolean {
  const text = String(feedback ?? "").trim();
  if (!text) return false;
  return CONTRASTS.test(text) || NAMES_AN_INSTRUCTION.test(text);
}

export function verdictContradictsItsFeedback(input: {
  verdict: "approved" | "retry" | "rejected";
  feedback: string;
}): boolean {
  const feedback = String(input.feedback ?? "").trim();
  if (!feedback) return false;
  // An approval is not a contradiction, and this line was briefly replaced with the opposite reading.
  // Measured 20 Dec, `d04b0437`: the metadata showed `review_verdict: approved` beside "Rewrite the
  // response to say the report is prepared and attached", and that looked like an approval ordering a
  // rewrite. It was not. The gate rows for the same turn are `answer_stage:reviewer_verdict` at
  // 18:46:08 followed by `answer_gate:reviewer_repair_covered` at 18:46:23: the reviewer rejected, the
  // repair ran and covered the objection, and `approved` is the state after the repair while
  // `review_feedback` still carries the objection that drove it. A guard built on that reading would
  // send every repaired-and-approved answer back into repair, so it is not here. If a pass ever does
  // come back `approved` carrying an order to rewrite, that is a real contradiction and it needs its
  // own evidence, not an inference from a row whose two fields come from different moments.
  if (input.verdict === "approved") return false;
  if (NAMES_AN_INSTRUCTION.test(feedback)) return false;
  // A contrast or a named defect means the sentence is doing the reviewer's work, not contradicting it.
  if (CONTRASTS.test(feedback)) return false;
  return APPROVING_FEEDBACK.test(feedback);
}

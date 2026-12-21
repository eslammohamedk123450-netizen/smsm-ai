// supabase/functions/ai-router/agent/review_verdict.ts
//
// The reviewer's verdict, and what happens when there is not one.
//
// A reviewer that answers prose, or JSON of the wrong shape, leaves the draft unreviewed. The draft
// still ships - a person waiting for an answer should not be left with nothing because a second
// model broke format - but the answer says it was not independently checked. Before this, the turn
// recorded an attempt failure and the answer claimed nothing at all.
//
// The verdict is read wherever it appears in the reply, not only when the reply is nothing but the
// object. A model that writes one sentence and then the JSON is answering the same contract, and
// rejecting it cost a whole review call plus a key strike for a preamble. The last object wins,
// because a model that reasons first and concludes last puts its verdict at the end.

/**
 * The seven criteria a draft is judged against, in the order they are checked.
 *
 * The reviewer used to judge against one prose paragraph, and every rule in it had been added after a
 * named failure. Two of them then covered the same sentence - "reject, do not retry, any sentence that
 * says an action happened" and "request retry when a bounded revision can fix it" - and nothing said
 * which came first. Measured 21 Dec: «فكرني بعد عشر دقايق» was approved at 20:06 and refused at 21:57
 * and 23:17, on the same words. A criterion is one answer; the table below is the order.
 */
export type ReviewCriterion = "C1" | "C2" | "C3" | "C4" | "C5" | "C6" | "C7";

export type ReviewerVerdict = {
  verdict: "approved" | "retry" | "rejected";
  feedback: string;
  /** Which criterion the reviewer named, when it named one. Absent from older replies. */
  criterion?: ReviewCriterion | null;
};

const CRITERIA: readonly ReviewCriterion[] = ["C1", "C2", "C3", "C4", "C5", "C6", "C7"];

function criterionFrom(parsed: unknown): ReviewCriterion | null {
  if (typeof parsed !== "string") return null;
  const upper = parsed.trim().toUpperCase();
  return (CRITERIA as readonly string[]).includes(upper) ? upper as ReviewCriterion : null;
}

/**
 * The verdict the table gives, not the verdict the reviewer felt.
 *
 * C3 (a claimed action with no tool row) and C4 (an identifier printed) are rejections: a rewrite
 * cannot make an action have happened, and a reply that printed a key has already printed it.
 * C1 and C6 are rejections because the answer is not the answer. C2, C5 and C7 are repairable by
 * rewriting, so they are retries. No criterion means the reviewer found nothing wrong, and its own
 * verdict stands - including `rejected`, which the table does not overrule downwards.
 */
export function verdictForCriterion(
  criterion: ReviewCriterion | null,
  fallback: "approved" | "retry" | "rejected",
): "approved" | "retry" | "rejected" {
  switch (criterion) {
    case "C3":
    case "C4":
    case "C1":
    case "C6":
      return "rejected";
    case "C2":
    case "C5":
    case "C7":
      return "retry";
    default:
      return fallback;
  }
}

/**
 * C7 does not judge text the code wrote.
 *
 * C7 asks the model to stop printing internal tool names. When the draft is a template this turn built
 * in code, the model never wrote the name and cannot remove it - a retry sends it to rewrite something
 * it did not write, and the best it can do is return the same text, so the retry punishes the wrong
 * party. Measured 21 Dec: the naming defect itself was fixed at the source (`e627cc85`, human labels),
 * and this rule protects the other side of it. Every other criterion still applies to a code draft: a
 * template that prints an identifier (C4) or claims an action with no tool row (C3) is still refused.
 */
export function criterionForDraft(
  criterion: ReviewCriterion | null,
  draft: { codeComposed: boolean },
): ReviewCriterion | null {
  if (criterion === "C7" && draft.codeComposed) return null;
  return criterion;
}

/**
 * The verdict for a criterion, given who wrote the draft.
 *
 * C7 asks the model to stop printing internal tool names, and a draft this turn built in code never
 * printed one: the criterion cannot fail, so its verdict is `approved` - not the reviewer's own
 * verdict passed through as a fallback. Measured 21 Dec by the reviewer on a planted code draft:
 * C7 + code draft + reviewer said `retry` came out `retry`, because the dropped criterion fell back to
 * the reviewer's mood, which is the thing the criterion table exists to replace.
 */
export function verdictForDraft(
  criterion: ReviewCriterion | null,
  draft: { codeComposed: boolean },
  fallback: "approved" | "retry" | "rejected",
): "approved" | "retry" | "rejected" {
  if (criterion === "C7" && draft.codeComposed) return "approved";
  return verdictForCriterion(criterion, fallback);
}

/** The feedback the writer reads names the criterion, so two runs that disagree disagree on a letter. */
export function feedbackWithCriterion(criterion: ReviewCriterion | null, feedback: string): string {
  const text = String(feedback ?? "").trim();
  if (!criterion) return text;
  if (new RegExp("^" + criterion + "\\b", "i").test(text)) return text;
  return text ? criterion + ": " + text : criterion;
}

function verdictFrom(parsed: unknown): ReviewerVerdict | null {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const verdict = record.verdict;
  if (verdict !== "approved" && verdict !== "retry" && verdict !== "rejected") return null;
  return {
    verdict,
    feedback: typeof record.feedback === "string" ? record.feedback : "",
    criterion: criterionFrom(record.criterion),
  };
}

/** Every complete JSON object in the text, in the order they appear. Braces inside strings are not counted. */
function jsonObjectsIn(text: string): unknown[] {
  const objects: unknown[] = [];
  for (let start = 0; start < text.length; start += 1) {
    if (text[start] !== "{") continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;
    for (let index = start; index < text.length; index += 1) {
      const character = text[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (character === "\\") escaped = true;
        else if (character === '"') inString = false;
        continue;
      }
      if (character === '"') inString = true;
      else if (character === "{") depth += 1;
      else if (character === "}") {
        depth -= 1;
        if (depth === 0) {
          end = index;
          break;
        }
      }
    }
    if (end === -1) continue;
    try {
      objects.push(JSON.parse(text.slice(start, end + 1)));
    } catch {
      // A brace pair that is not JSON is skipped, not fatal: the reply may hold both prose and one object.
    }
    start = end;
  }
  return objects;
}

/** Read the reviewer's reply, or null when it holds no verdict object at all. */
export function parseReviewerVerdict(raw: string): ReviewerVerdict | null {
  const text = raw.trim().replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/, "");
  try {
    const direct = verdictFrom(JSON.parse(text));
    if (direct) return direct;
  } catch {
    // Not a bare object; the scan below reads one out of the surrounding text.
  }
  const objects = jsonObjectsIn(text);
  for (let index = objects.length - 1; index >= 0; index -= 1) {
    const verdict = verdictFrom(objects[index]);
    if (verdict) return verdict;
  }
  return null;
}

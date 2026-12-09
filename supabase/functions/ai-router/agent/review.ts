// supabase/functions/ai-router/agent/review.ts
//
// The review stage: before the answer reaches him, does it actually do what he asked, for this
// request specifically?
//
// It is not the claim guard. The claim guard asks "is every stated fact supported by an observation".
// Review asks the other question: "is this a good answer to this request" - which is why the thinking
// stage writes `done`, the few things that make a result good for this particular ask, and review
// judges against those and nothing else.
//
// The rules in code:
//   * review never rewrites the answer and never touches a fact; it names what is wrong;
//   * a "revise" with no named problem is not a revise - it is a pass, because an unexplained
//     objection is not something a person can act on;
//   * with no `done` criteria, review cannot judge quality at all, so it only checks the things that
//     are facts (an empty answer, a failure nobody mentioned);
//   * one revision, then the answer ships - with the honest words - so review cannot spend the turn;
//   * a blocked verdict is for what the agent cannot fix by writing better: a missing connection, a
//     refusal, something only he can do.

import type { LedgerEntry } from "./staged_loop.ts";

export type ReviewProblemKind = "empty" | "missing_failure" | "unsupported" | "unmet" | "unclear";

export interface ReviewProblem {
  kind: ReviewProblemKind;
  text: string;
}

export type ReviewVerdict =
  | { verdict: "pass" }
  | { verdict: "revise"; problems: ReviewProblem[] }
  | { verdict: "blocked"; problems: ReviewProblem[] };

export const REVIEW_LIMITS = {
  /** One rewrite. A second review of the rewrite is a fresh judgement, not another loop. */
  revisions: 1,
  /** Problems a review may name before it is noise. */
  problems: 4,
};

/** The model's judgement, validated. Null means the stage failed and the loop says so. */
export function parseReview(raw: string): { verdict: "pass" | "revise"; problems: string[] } | null {
  const text = String(raw ?? "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  if (!text || text.length > 4000) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const verdict = record.verdict === "revise" ? "revise" : record.verdict === "pass" ? "pass" : null;
  if (!verdict) return null;
  const problems = (Array.isArray(record.problems) ? record.problems : [])
    .map((entry) => (typeof entry === "string" ? entry.trim().slice(0, 300) : ""))
    .filter(Boolean)
    .slice(0, REVIEW_LIMITS.problems);
  return { verdict, problems };
}

export interface ReviewInput {
  answer: string;
  ledger: LedgerEntry[];
  /** What a good result looks like for this request, from the thinking note. */
  done: string[];
  /** The model's judgement, when it was asked and answered. */
  judged: { verdict: "pass" | "revise"; problems: string[] } | null;
  /** Revisions already used this turn. */
  revisionsUsed?: number;
  /** True when the loop already decided the turn cannot be finished (a refusal, a missing channel). */
  blocked?: boolean;
}

/**
 * The verdict the loop acts on: the model's judgement where it is actionable, the facts always.
 * A revise with no problem named is a pass, and with the revision spent the answer ships.
 */
export function reviewVerdict(input: ReviewInput): ReviewVerdict {
  const problems: ReviewProblem[] = [];

  if (!input.answer.trim()) problems.push({ kind: "empty", text: "الرد فاضي." });

  const failed = input.ledger.filter((entry) => entry.status === "failed");
  const unmentioned = failed.filter((entry) => {
    const words = entry.words.trim().slice(0, 40);
    return words.length > 0 && !input.answer.includes(words);
  });
  for (const entry of unmentioned) {
    problems.push({ kind: "missing_failure", text: `${entry.action} فشل ومش مذكور في الرد.` });
  }

  if (input.blocked) {
    return problems.length ? { verdict: "blocked", problems } : { verdict: "blocked", problems: [] };
  }

  if (problems.length) {
    return { verdict: "revise", problems };
  }

  // With nothing written down about what a good result is, the model has nothing to judge against,
  // so its objection - if it made one - is not actionable.
  if (input.done.length === 0) return { verdict: "pass" };

  if (!input.judged) return { verdict: "pass" };
  if (input.judged.verdict === "pass") return { verdict: "pass" };
  if (input.judged.problems.length === 0) return { verdict: "pass" };

  if ((input.revisionsUsed ?? 0) >= REVIEW_LIMITS.revisions) return { verdict: "pass" };

  return {
    verdict: "revise",
    problems: input.judged.problems.slice(0, REVIEW_LIMITS.problems).map((text) => ({ kind: "unmet" as const, text })),
  };
}

/** The problems as one line each, for the rewrite prompt and for the record. */
export function problemsLine(problems: ReviewProblem[]): string {
  return problems.map((problem) => `- ${problem.text}`).join("\n");
}

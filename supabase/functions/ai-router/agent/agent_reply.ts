// The words a person reads when the Agent loop does not end in an answer.
//
// Every one of these is one plain Egyptian sentence, and none of them names an internal thing:
// not planning, not a model, not a provider, not a step, not a reason code. The sentence he read
// before this file existed was "تعذر الحصول على قرار تخطيط صالح من النماذج المتاحة بعد محاولتين، فلم
// أنفذ أي إجراء غير مؤكد. السبب التشغيلي مسجل مع هذه المحاولة." - two clauses of machinery and no
// answer. A person who reads that learns nothing and has nothing to do next.

import { PRESSURE_ANSWER } from "../../_shared/turn_failure.ts";

/**
 * The dead end is the same one sentence every failure in the turn sends, so a person never reads two
 * different explanations for the same thing. The name stays for the callers that check for it.
 */
export const PLAIN_DEAD_END = PRESSURE_ANSWER;

export interface AgentReplyInput {
  status: string;
  reason?: string | null;
  answer?: string | null;
  question?: string | null;
  /** The answer the direct fallback produced, when the planner could not decide. */
  fallbackAnswer?: string | null;
  operationalReply?: string | null;
  connectorReadCompleted?: boolean;
  connectorWriteCompleted?: boolean;
  connectorToolkit?: string | null;
}

/** The one line a person reads for a loop that ended without an answer. */
export function agentReplyFor(input: AgentReplyInput): string {
  const fallback = String(input.fallbackAnswer ?? "").trim();
  if (fallback) return fallback;

  if (input.status === "completed") {
    const answer = String(input.answer ?? "").trim();
    return answer || PLAIN_DEAD_END;
  }
  if (input.status === "needs_clarification") {
    const question = String(input.question ?? "").trim();
    return question || "محتاج أعرف حاجة أكتر عن طلبك قبل ما أكمّل: قولّي التفاصيل اللي ناقصة.";
  }
  if (input.status === "needs_confirmation") {
    return "محتاج موافقتك على العملية دي قبل ما أنفّذها. بص على التفاصيل ووافق وأنا أكمّل.";
  }
  if (input.status === "cancelled") {
    return "وقفت المهمة زي ما طلبت، والخطوات اللي خلصت قبل كده محسوبة.";
  }
  if (input.connectorReadCompleted) {
    const toolkit = String(input.connectorToolkit ?? "").trim() || "التطبيق المتصل";
    return `قدرت أقرأ من ${toolkit}، بس ماقدرتش أطلع لك خلاصة موثوقة من اللي رجع. ماقولتش أي حاجة من عندي.`;
  }
  if (input.connectorWriteCompleted) {
    const toolkit = String(input.connectorToolkit ?? "").trim() || "التطبيق المتصل";
    return `${toolkit} أكد إن العملية اتنفذت، بس ماقدرتش أكتب لك رد موثوق بعدها.`;
  }
  // An unknown tool is a failure like any other: naming the tool would tell the person nothing they
  // can act on, and the router records which tool it was.
  return PLAIN_DEAD_END;
}

/**
 * True when this ending is a failure: the person reads the one sentence and the router owes a cause
 * row for it. Asked by comparing against the sentence itself, so the two can never drift apart.
 */
export function agentReplyIsFailure(input: AgentReplyInput): boolean {
  return agentReplyFor(input) === PLAIN_DEAD_END;
}

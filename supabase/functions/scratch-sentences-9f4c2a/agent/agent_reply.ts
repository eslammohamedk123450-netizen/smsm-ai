// The words a person reads when the Agent loop does not end in an answer.
//
// Every one of these is one plain Egyptian sentence, and none of them names an internal thing:
// not planning, not a model, not a provider, not a step, not a reason code. The sentence he read
// before this file existed was "تعذر الحصول على قرار تخطيط صالح من النماذج المتاحة بعد محاولتين، فلم
// أنفذ أي إجراء غير مؤكد. السبب التشغيلي مسجل مع هذه المحاولة." - two clauses of machinery and no
// answer. A person who reads that learns nothing and has nothing to do next.

import { PRESSURE_ANSWER, toolFailureSentenceFor } from "../../_shared/turn_failure.ts";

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
  /** The tool that failed in this turn, when one did. A turn that stopped because of it tells the
   *  person what happened to that tool, not what happened to the loop. */
  toolFailure?: { tool: string; reason: string } | null;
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
  // A tool that failed is what the person needs to hear about. The loop's own report - «لقيت نفسي
  // بعيد نفس الخطوة» - is us talking to ourselves, and it was his first complaint on 14 Dec.
  const failedTool = input.toolFailure ?? null;
  if (failedTool && failedTool.tool) return toolFailureSentenceFor(failedTool.tool, failedTool.reason);
  // An unknown tool is a failure like any other: naming the tool would tell the person nothing they
  // can act on, and the router records which tool it was.
  return PLAIN_DEAD_END;
}

/**
 * True when this ending is a failure: the person reads the one sentence and the router owes a cause
 * row for it. Asked by comparing against the sentence itself, so the two can never drift apart.
 */
export function agentReplyIsFailure(input: AgentReplyInput): boolean {
  // A turn that stopped on a failed tool is a failure too, even though its sentence is that tool's
  // own: the cause row is still owed, and it names the tool and its reason.
  if (input.status === "failed" && input.toolFailure?.tool) return true;
  return agentReplyFor(input) === PLAIN_DEAD_END;
}

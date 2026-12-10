// The words a person reads when the Agent loop does not end in an answer.
//
// Every one of these is one plain Egyptian sentence, and none of them names an internal thing:
// not planning, not a model, not a provider, not a step, not a reason code. The sentence he read
// before this file existed was "تعذر الحصول على قرار تخطيط صالح من النماذج المتاحة بعد محاولتين، فلم
// أنفذ أي إجراء غير مؤكد. السبب التشغيلي مسجل مع هذه المحاولة." - two clauses of machinery and no
// answer. A person who reads that learns nothing and has nothing to do next.

export const PLAIN_DEAD_END = "معلش، ماحصلتش على رد في المرة دي. جرب تسألني تاني بعد شوية.";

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
  if (input.reason === "unknown_tool") {
    return "مش هعمل حاجة دلوقتي: الأداة اللي الطلب محتاجها مش متاحة عندي.";
  }
  return PLAIN_DEAD_END;
}

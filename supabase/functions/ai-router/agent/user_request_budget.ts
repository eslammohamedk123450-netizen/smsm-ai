// supabase/functions/ai-router/agent/user_request_budget.ts
//
// How many requests one person may make in a window.
//
// The owner's order at 02:23: he wants to be able to control how many requests a single
// user gets, and a refusal must be polite rather than a failure. So the budget answers
// three things and nothing else: is this request allowed, how many are left, and what
// the person is told when they are out.
//
// A limit of zero or below means unlimited, because that is how the setting is cleared.
// The window is a plain rolling count of requests inside the last N minutes; it is not
// a token budget, and the doc says so.

export interface UserBudgetDecision {
  allowed: boolean;
  limit: number;
  used: number;
  remaining: number;
  retryAfterMinutes: number;
  /** The sentence a person reads when refused. Empty when allowed. */
  message: string;
}

export interface UserBudgetInput {
  used: number;
  limit: number;
  windowMinutes: number;
  /** Minutes until the oldest request in the window falls out of it. */
  minutesUntilOldestExpires?: number;
}

export function evaluateUserBudget(input: UserBudgetInput): UserBudgetDecision {
  const used = Math.max(0, Math.floor(Number(input.used) || 0));
  const limit = Math.floor(Number(input.limit) || 0);
  const windowMinutes = Math.max(1, Math.floor(Number(input.windowMinutes) || 60));

  if (limit <= 0) {
    return { allowed: true, limit: 0, used, remaining: -1, retryAfterMinutes: 0, message: "" };
  }
  if (used < limit) {
    return { allowed: true, limit, used, remaining: limit - used, retryAfterMinutes: 0, message: "" };
  }
  const retry = Math.max(1, Math.ceil(Number(input.minutesUntilOldestExpires ?? windowMinutes)));
  return {
    allowed: false,
    limit,
    used,
    remaining: 0,
    retryAfterMinutes: retry,
    message: `وصلت لحد الرسايل المسموح لك في الفترة دي (${limit} رسالة كل ${windowMinutes} دقيقة). جرّب تاني بعد ${retry} دقيقة، ولو محتاج أكتر قول لي وأنا أرفعه لك.`,
  };
}

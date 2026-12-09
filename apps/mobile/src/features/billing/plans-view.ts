export type Plan = { id: number; name: string; tier_key?: string | null; description: string | null; price: number; currency: string; billing_period: string; monthly_credits: number; daily_credits: number; max_requests: number; sort_order: number };
export type Feature = { id: number; plan_id: number; title: string; value: string; sort_order: number };

export type PlansQuery<T> = { data: T | null; error: { message?: string } | null };

export interface PlansViewInput {
  plans: PlansQuery<Plan[]>;
  features: PlansQuery<Feature[]>;
  tier: PlansQuery<string>;
  isArabic: boolean;
}

export interface PlansView {
  plans: Plan[];
  features: Feature[];
  currentTier: string | null;
  error: string | null;
  notice: string | null;
}

/**
 * The plans list is the screen. The feature bullets and the current-tier check
 * are secondary: when either cannot be read the plans still render, the screen
 * says what is missing, and it never marks a plan as "current" on a guess.
 */
export function resolvePlansView(input: PlansViewInput): PlansView {
  const view: PlansView = {
    plans: input.plans.error ? [] : (input.plans.data ?? []),
    features: input.features.error ? [] : (input.features.data ?? []),
    currentTier: !input.tier.error && typeof input.tier.data === "string" ? input.tier.data.toLowerCase() : null,
    error: null,
    notice: null,
  };

  if (input.plans.error) {
    view.error = input.isArabic
      ? "تعذر تحميل الباقات. حاول مرة أخرى."
      : "Could not load the plans. Try again.";
    return view;
  }

  const missing: string[] = [];
  if (input.features.error) missing.push(input.isArabic ? "المميزات" : "the feature list");
  if (input.tier.error) missing.push(input.isArabic ? "التحقق من اشتراكك الحالي" : "your current subscription check");
  if (missing.length > 0) {
    view.notice = input.isArabic
      ? `الباقات ظاهرة، لكن ${missing.join(" و")} غير متاح حاليًا.`
      : `The plans are shown, but ${missing.join(" and ")} is unavailable right now.`;
  }
  return view;
}

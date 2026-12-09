// Pure decision logic for the plans screen, kept out of the component so the
// "a secondary table is missing" case can be tested without a renderer.
//
// Only the plans query is load-bearing: it is the whole screen. The feature
// list is decoration and the current-tier lookup only marks one card, so a
// failure in either of those must not take the plans down with it.

export type PlanRow = {
  id: number;
  name: string;
  tier_key?: string | null;
  description: string | null;
  price: number;
  currency: string;
  billing_period: string;
  monthly_credits: number;
  daily_credits: number;
  max_requests: number;
  sort_order: number;
};

export type PlanFeatureRow = { id: number; plan_id: number; title: string; value: string; sort_order: number };

export type PlanQueryResult = { data?: unknown; error?: unknown };

export type PlanLoadInput = {
  plans: PlanQueryResult;
  features: PlanQueryResult;
  tier: PlanQueryResult;
};

export type PlanLoadResult = {
  plans: PlanRow[];
  features: PlanFeatureRow[];
  currentTier: string;
  plansFailed: boolean;
};

function rows<T>(result: PlanQueryResult): T[] {
  return Array.isArray(result.data) ? (result.data as T[]) : [];
}

export function resolvePlanLoad(input: PlanLoadInput): PlanLoadResult {
  const plansFailed = Boolean(input.plans.error);
  const plans = plansFailed ? [] : rows<PlanRow>(input.plans);
  // A missing subscription_plan_features table lands here: features go quiet,
  // the plans stay on screen.
  const features = input.features.error ? [] : rows<PlanFeatureRow>(input.features);
  // A failed tier lookup only means we cannot mark the current plan; the free
  // tier is the safe label and never hides the plans.
  const tier = input.tier.error ? null : input.tier.data;
  const currentTier = typeof tier === "string" && tier.trim() ? tier.trim().toLowerCase() : "free";
  return { plans, features, currentTier, plansFailed };
}

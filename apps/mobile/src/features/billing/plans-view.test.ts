import { resolvePlansView, type Feature, type Plan, type PlansViewInput } from "./plans-view";

const plan: Plan = {
  id: 1,
  name: "Pro",
  tier_key: "pro",
  description: "For coding",
  price: 199,
  currency: "EGP",
  billing_period: "monthly",
  monthly_credits: 5000,
  daily_credits: 200,
  max_requests: 100,
  sort_order: 2,
};
const feature: Feature = { id: 1, plan_id: 1, title: "نماذج", value: "كل النماذج", sort_order: 1 };

const ok = <T,>(data: T) => ({ data, error: null });
const fail = <T,>() => ({ data: null as T | null, error: { message: "PGRST205 missing" } });

function input(overrides: Partial<PlansViewInput> = {}): PlansViewInput {
  return {
    plans: ok([plan]),
    features: ok([feature]),
    tier: ok("free"),
    isArabic: true,
    ...overrides,
  };
}

describe("resolvePlansView", () => {
  test("still shows the plans when the feature table is missing", () => {
    const view = resolvePlansView(input({ features: fail<Feature[]>() }));

    expect(view.error).toBeNull();
    expect(view.plans).toHaveLength(1);
    expect(view.features).toEqual([]);
    expect(view.notice).toContain("المميزات");
  });

  test("still shows the plans when the tier check fails, without claiming a current plan", () => {
    const view = resolvePlansView(input({ tier: fail<string>() }));

    expect(view.error).toBeNull();
    expect(view.plans).toHaveLength(1);
    expect(view.currentTier).toBeNull();
    expect(view.notice).toContain("اشتراكك");
  });

  test("reports an error only when the plans themselves cannot be read", () => {
    const view = resolvePlansView(input({ plans: fail<Plan[]>() }));

    expect(view.error).not.toBeNull();
    expect(view.plans).toEqual([]);
  });

  test("has no notice when every read succeeds", () => {
    const view = resolvePlansView(input());

    expect(view.error).toBeNull();
    expect(view.notice).toBeNull();
    expect(view.currentTier).toBe("free");
    expect(view.features).toHaveLength(1);
  });
});

import { resolvePlanLoad } from "./plan-load";

const plan = {
  id: 1,
  name: "SULY Lite",
  tier_key: "lite",
  description: null,
  price: 0,
  currency: "EGP",
  billing_period: "monthly",
  monthly_credits: 100,
  daily_credits: 10,
  max_requests: 50,
  sort_order: 1,
};

const feature = { id: 7, plan_id: 1, title: "Web search", value: "yes", sort_order: 1 };

describe("resolvePlanLoad", () => {
  test("keeps the plans when the feature table is missing", () => {
    const result = resolvePlanLoad({
      plans: { data: [plan], error: null },
      features: { data: null, error: { code: "PGRST205", message: "Could not find the table" } },
      tier: { data: "lite", error: null },
    });
    expect(result.plansFailed).toBe(false);
    expect(result.plans).toHaveLength(1);
    expect(result.features).toEqual([]);
    expect(result.currentTier).toBe("lite");
  });

  test("keeps the plans when the tier lookup fails", () => {
    const result = resolvePlanLoad({
      plans: { data: [plan], error: null },
      features: { data: [feature], error: null },
      tier: { data: null, error: { message: "function not found" } },
    });
    expect(result.plansFailed).toBe(false);
    expect(result.features).toEqual([feature]);
    expect(result.currentTier).toBe("free");
  });

  test("reports a failure only when the plans themselves fail", () => {
    const result = resolvePlanLoad({
      plans: { data: null, error: { message: "boom" } },
      features: { data: [feature], error: null },
      tier: { data: "pro", error: null },
    });
    expect(result.plansFailed).toBe(true);
    expect(result.plans).toEqual([]);
    // The feature rows are still reported; the screen only hides them because
    // there are no plans to attach them to.
    expect(result.features).toEqual([feature]);
  });

  test("lowercases the tier and treats a blank one as free", () => {
    const upper = resolvePlanLoad({
      plans: { data: [plan], error: null },
      features: { data: [], error: null },
      tier: { data: "MAX", error: null },
    });
    expect(upper.currentTier).toBe("max");
    const blank = resolvePlanLoad({
      plans: { data: [plan], error: null },
      features: { data: [], error: null },
      tier: { data: "  ", error: null },
    });
    expect(blank.currentTier).toBe("free");
  });
});

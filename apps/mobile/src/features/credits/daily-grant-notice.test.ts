import { describeDailyGrantNotice } from "./daily-grant-notice";

describe("describeDailyGrantNotice", () => {
  test("tells the user the daily grant did not run instead of only logging it", () => {
    const notice = describeDailyGrantNotice({ error: { message: "Could not find the function public.suly_claim_daily_credits" }, isArabic: true });

    expect(notice).not.toBeNull();
    expect(notice).toContain("رصيد اليوم");
  });

  test("says nothing when the grant ran", () => {
    expect(describeDailyGrantNotice({ error: null, isArabic: true })).toBeNull();
  });

  test("speaks English when the app is in English", () => {
    const notice = describeDailyGrantNotice({ error: { message: "failed" }, isArabic: false });

    expect(notice).toContain("daily credits");
  });
});

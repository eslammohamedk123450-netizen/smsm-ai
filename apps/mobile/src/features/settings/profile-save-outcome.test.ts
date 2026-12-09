import { describeProfileSaveOutcome } from "./profile-save-outcome";

describe("describeProfileSaveOutcome", () => {
  test("does not claim the save failed when only the profile-record sync failed", () => {
    const outcome = describeProfileSaveOutcome({
      authError: null,
      profileError: { message: "Could not find the function public.suly_upsert_my_profile" },
      isArabic: true,
    });

    expect(outcome.tone).toBe("warning");
    expect(outcome.message).toContain("اسم حسابك");
    expect(outcome.message).toContain("ملفك");
  });

  test("reports a failure when the account name itself could not be changed", () => {
    const outcome = describeProfileSaveOutcome({
      authError: { message: "network" },
      profileError: null,
      isArabic: true,
    });

    expect(outcome.tone).toBe("error");
    expect(outcome.message).toContain("تعذر");
  });

  test("reports success when both writes succeed", () => {
    const outcome = describeProfileSaveOutcome({ authError: null, profileError: null, isArabic: false });

    expect(outcome.tone).toBe("success");
    expect(outcome.message).toBe("Account name updated.");
  });
});

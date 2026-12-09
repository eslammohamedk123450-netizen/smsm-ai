import { mapAuthError } from "./auth-errors";

describe("mapAuthError", () => {
  it("explains that an unconfirmed email needs confirmation", () => {
    expect(mapAuthError(new Error("Email not confirmed"))).toContain("لم يتم تأكيد هذا البريد الإلكتروني");
  });

  it("explains invalid and expired OTP codes", () => {
    expect(mapAuthError(new Error("Token has expired or is invalid"))).toContain("رمز التحقق غير صحيح");
  });

  it("explains email-send rate limits", () => {
    expect(mapAuthError(new Error("over_email_send_rate_limit"))).toContain("أرسلت طلبات كثيرة");
  });

  it("names the failure as account creation when a signup is refused", () => {
    expect(mapAuthError(new Error("unexpected_failure"), "signup")).toContain("تعذّر إنشاء الحساب");
    expect(mapAuthError(new Error("unexpected_failure"))).toContain("تعذّر إكمال تسجيل الدخول");
  });

  it("reports a confirmation-email delivery failure separately from bad input", () => {
    expect(mapAuthError(new Error("Error sending confirmation email"), "signup")).toContain("رسالة تأكيد الحساب");
  });
});

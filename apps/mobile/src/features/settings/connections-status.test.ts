import { describeConnectionsFailure } from "./connections-status";

describe("describeConnectionsFailure", () => {
  test("names the real cause instead of apologising when Composio is not set up", () => {
    const arabic = describeConnectionsFailure(new Error("خدمة التطبيقات المرتبطة غير مهيأة على الخادم. أضف إعداد Composio ثم أعد المحاولة."), true);
    expect(arabic).toContain("مش متظبطة على السيرفر");
    expect(arabic).not.toContain("تعذر التحقق");

    const english = describeConnectionsFailure(new Error("Composio is not configured on the server."), false);
    expect(english).toContain("not set up on the server");
    expect(english).not.toContain("Supabase");
  });

  test("says the session expired when the status call was rejected for auth", () => {
    const message = describeConnectionsFailure(new Error("سجّل الدخول مجددًا لإدارة التطبيقات المرتبطة."), true);
    expect(message).toContain("جلسة الدخول انتهت");
  });

  test("says the service is not answering when the call failed at the network", () => {
    const message = describeConnectionsFailure(new Error("Failed to send a request to the edge function"), false);
    expect(message).toContain("not answering");
  });

  test("carries the underlying message when the cause is none of the known ones", () => {
    const message = describeConnectionsFailure(new Error("unexpected toolkit payload"), false);
    expect(message).toContain("unexpected toolkit payload");
  });
});

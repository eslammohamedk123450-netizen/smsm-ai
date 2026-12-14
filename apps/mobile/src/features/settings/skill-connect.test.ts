// The row must offer a tap exactly when a connection is what is missing, and never otherwise.
import { connectOutcomeMessage, connectTargetFor } from "./skill-connect";

const gmailRow = { available: false, connectToolkit: "gmail" };

describe("connectTargetFor", () => {
  it("offers the connection for an unavailable row that names a toolkit", () => {
    const target = connectTargetFor(gmailRow, true);
    expect(target).toEqual({ toolkit: "gmail", label: "جيميل", action: "وصّل حسابك" });
  });

  it("says nothing on a row that is already available", () => {
    expect(connectTargetFor({ available: true, connectToolkit: "gmail" }, true)).toBeNull();
  });

  it("does not offer a connection when the row waits on a key, not an account", () => {
    expect(connectTargetFor({ available: false, connectToolkit: null }, true)).toBeNull();
  });

  it("ignores a toolkit the app cannot connect", () => {
    expect(connectTargetFor({ available: false, connectToolkit: "slack" }, true)).toBeNull();
  });

  it("names the service in the language the person is reading", () => {
    expect(connectTargetFor({ available: false, connectToolkit: "github" }, false)).toEqual({
      toolkit: "github",
      label: "GitHub",
      action: "Connect your account",
    });
  });
});

describe("connectOutcomeMessage", () => {
  const target = connectTargetFor(gmailRow, true)!;

  it("confirms only a connection the catalog has already shown as available", () => {
    expect(connectOutcomeMessage(true, target, true)).toContain("تم ربط جيميل");
  });

  it("never claims success when the catalog still shows the row locked", () => {
    const message = connectOutcomeMessage(false, target, true);
    expect(message).not.toContain("تم ربط");
    expect(message).toContain("من غير تأكيد الاتصال");
  });
});

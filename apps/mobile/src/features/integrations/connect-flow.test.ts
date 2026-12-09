import { connectCallbackUrl, connectResultMessage, connectRowAction, connectRowStateLabel, familyCountLabel, webConnectCallback, APP_CONNECT_CALLBACK, FAMILY_FOR_TOOLKIT } from "./connect-flow";

describe("connectCallbackUrl", () => {
  it("returns the app's own deep link on a phone, naming the row", () => {
    expect(connectCallbackUrl("github", "ios")).toBe("suly-agent-ai://integrations?connected=github");
    expect(connectCallbackUrl("googlecalendar", "android")).toBe("suly-agent-ai://integrations?connected=googlecalendar");
  });

  it("returns the integrations page on the web, keeping the export's base path", () => {
    expect(connectCallbackUrl("googledrive", "web", "https://suly.cloud", "")).toBe("https://suly.cloud/integrations?connected=googledrive");
    expect(connectCallbackUrl("github", "web", "https://suly.cloud", "/preview")).toBe("https://suly.cloud/preview/integrations?connected=github");
    expect(webConnectCallback("https://suly.cloud/", "/", "gmail")).toBe("https://suly.cloud/integrations?connected=gmail");
  });

  it("falls back to the deep link when the web origin is unknown", () => {
    expect(connectCallbackUrl("gmail", "web", null)).toBe(`${APP_CONNECT_CALLBACK}?connected=gmail`);
    expect(connectCallbackUrl("gmail", "web", "")).toBe(`${APP_CONNECT_CALLBACK}?connected=gmail`);
  });
});

describe("connectResultMessage", () => {
  it("only says connected when the account status says connected", () => {
    const done = connectResultMessage(true, "GitHub", true);
    expect(done.tone).toBe("success");
    expect(done.message).toContain("GitHub");
    expect(done.message).toContain("تم ربط");
  });

  it("says it is not confirmed, and points at the refresh, when the account is not connected", () => {
    const pending = connectResultMessage(false, "التقويم", true);
    expect(pending.tone).toBe("info");
    expect(pending.message).toContain("لسه ما اتأكدش");
    expect(pending.message).not.toContain("تم ربط");
  });

  it("speaks English when the screen is in English", () => {
    expect(connectResultMessage(true, "Drive", false).message).toBe("Drive is connected, and its skills are open.");
    expect(connectResultMessage(false, "Drive", false).tone).toBe("info");
  });
});

describe("the count beside a row", () => {
  it("reads as available out of total", () => {
    expect(familyCountLabel(0, 24)).toBe("0/24");
    expect(familyCountLabel(24, 24)).toBe("24/24");
  });

  it("maps each connectable service to the catalog's family name", () => {
    expect(FAMILY_FOR_TOOLKIT).toEqual({
      gmail: "gmail",
      googlecalendar: "calendar",
      googledrive: "drive",
      github: "github",
    });
  });
});

describe("what a connect row says and does", () => {
  it("says connected only when the account is connected", () => {
    expect(connectRowStateLabel({ connected: true, isArabic: true })).toBe("متصل");
    expect(connectRowStateLabel({ connected: false, isArabic: true })).toBe("غير متصل · اضغط للربط");
    expect(connectRowStateLabel({ connected: false, busy: true, isArabic: true })).toBe("بنفتح صفحة الربط…");
  });

  it("connects on the tap while disconnected, and manages once connected", () => {
    expect(connectRowAction(false)).toBe("connect");
    expect(connectRowAction(true)).toBe("manage");
  });
});

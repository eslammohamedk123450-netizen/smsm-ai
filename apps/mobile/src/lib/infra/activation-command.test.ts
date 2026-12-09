import {
  activationOutcomeMessage,
  interpretActivationResponse,
  isActivationCommand,
  parseActivationCommand,
  shouldReportActivationFailure,
} from "../../../../../supabase/functions/_shared/activation_command";

describe("parseActivationCommand", () => {
  it("parses the documented form and uppercases the code", () => {
    expect(parseActivationCommand("!ACTIVATE_LIBRARY-2026")).toEqual({ code: "LIBRARY-2026", raw: "!ACTIVATE_LIBRARY-2026", explicit: true });
    expect(parseActivationCommand("  !activate_library2026  ")?.code).toBe("LIBRARY2026");
  });

  it("accepts a dash separator and loose spacing", () => {
    expect(parseActivationCommand("!ACTIVATE-LIBRARY2026")?.code).toBe("LIBRARY2026");
    expect(parseActivationCommand("!ACTIVATE LIBRARY2026")?.code).toBe("LIBRARY2026");
    expect(parseActivationCommand("! ACTIVATE : LIBRARY2026")?.code).toBe("LIBRARY2026");
  });

  it("finds the command inside a longer message", () => {
    expect(parseActivationCommand("مرحبا !ACTIVATE_LIBRARY2026 شكرا")).toEqual({
      code: "LIBRARY2026",
      raw: "مرحبا !ACTIVATE_LIBRARY2026 شكرا",
      explicit: true,
    });
    expect(parseActivationCommand("كود التفعيل: !activate_LIBRARY-2026")?.explicit).toBe(true);
  });

  it("treats a message that is only a code as an implicit attempt", () => {
    expect(parseActivationCommand("LIBRARY-2026ABCD")).toEqual({ code: "LIBRARY-2026ABCD", raw: "LIBRARY-2026ABCD", explicit: false });
  });

  it("rejects ordinary messages", () => {
    expect(parseActivationCommand("اشرح لي محاضرة الشبكات")).toBeNull();
    // Without the `!` it is read as a bare code: an attempt, not a command.
    expect(parseActivationCommand("ACTIVATE_LIBRARY2026")?.explicit).toBe(false);
    expect(parseActivationCommand("!ACTIVATE_")).toBeNull();
    expect(parseActivationCommand("!ACTIVATE_abc")).toBeNull();
    expect(parseActivationCommand("hello")).toBeNull();
    expect(parseActivationCommand("")).toBeNull();
    expect(parseActivationCommand(null)).toBeNull();
    expect(parseActivationCommand(undefined)).toBeNull();
  });

  it("exposes a boolean helper", () => {
    expect(isActivationCommand("!ACTIVATE_LIBRARY2026")).toBe(true);
    expect(isActivationCommand("hello")).toBe(false);
  });
});

describe("interpretActivationResponse", () => {
  it("maps a fresh activation with the feature's own message", () => {
    expect(interpretActivationResponse({ success: true, feature_key: "library", label: "LIBRARY", activation_message: "تم التفعيل" }))
      .toEqual({ outcome: "activated", featureKey: "library", label: "LIBRARY", activationMessage: "تم التفعيل" });
  });

  it("maps a repeat activation", () => {
    expect(interpretActivationResponse({ success: true, already_active: true, feature_key: "library" }))
      .toEqual({ outcome: "already_active", featureKey: "library", label: null, activationMessage: null });
  });

  it("keeps known failure codes", () => {
    expect(interpretActivationResponse({ success: false, error: "code_expired" }).outcome).toBe("code_expired");
    expect(interpretActivationResponse({ success: false, error: "unknown_code" }).outcome).toBe("unknown_code");
  });

  it("collapses unknown payloads to a safe outcome", () => {
    expect(interpretActivationResponse(null).outcome).toBe("unavailable");
    expect(interpretActivationResponse({ success: false, error: "relation does not exist" }).outcome).toBe("unavailable");
  });
});

describe("activationOutcomeMessage", () => {
  it("prefers the feature's own success message", () => {
    expect(activationOutcomeMessage("activated", "LIBRARY", "تم تفعيل نظام LIBRARY. مرحبًا بك.")).toBe("تم تفعيل نظام LIBRARY. مرحبًا بك.");
    expect(activationOutcomeMessage("already_active", "LIBRARY", "تم تفعيل نظام LIBRARY. مرحبًا بك.")).toBe("تم تفعيل نظام LIBRARY. مرحبًا بك.");
  });

  it("prefixes the feature label when the feature has no message", () => {
    expect(activationOutcomeMessage("activated", "LIBRARY")).toContain("LIBRARY");
  });

  it("never leaks server error text", () => {
    const message = activationOutcomeMessage("unavailable", null);
    expect(message).not.toMatch(/relation|sql|exception/i);
    expect(message.length).toBeGreaterThan(10);
  });
});

describe("shouldReportActivationFailure", () => {
  const explicit = { code: "X1", raw: "!ACTIVATE_X1", explicit: true };
  const implicit = { code: "X1", raw: "X1", explicit: false };

  it("always answers a successful activation", () => {
    expect(shouldReportActivationFailure(implicit, "activated")).toBe(true);
    expect(shouldReportActivationFailure(explicit, "already_active")).toBe(true);
  });

  it("answers failures only for explicit commands", () => {
    expect(shouldReportActivationFailure(explicit, "unknown_code")).toBe(true);
    expect(shouldReportActivationFailure(implicit, "unknown_code")).toBe(false);
  });
});

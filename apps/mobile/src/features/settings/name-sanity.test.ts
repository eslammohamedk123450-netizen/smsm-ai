import { checkDisplayName } from "./name-sanity";

describe("checkDisplayName", () => {
  it("accepts names a person would recognise", () => {
    expect(checkDisplayName("Eslam Mohamed")).toBeNull();
    expect(checkDisplayName("محمد")).toBeNull();
    expect(checkDisplayName("عبد الرحمن")).toBeNull();
    expect(checkDisplayName("O'Brien")).toBeNull();
    expect(checkDisplayName("Jean-Luc")).toBeNull();
    expect(checkDisplayName("J. Smith")).toBeNull();
  });

  it("flags an account with no name at all", () => {
    expect(checkDisplayName("")).toBe("empty");
    expect(checkDisplayName("   ")).toBe("empty");
    expect(checkDisplayName(null)).toBe("empty");
  });

  it("flags a default name the product itself hands out", () => {
    expect(checkDisplayName("Admin")).toBe("default");
    expect(checkDisplayName("user")).toBe("default");
    expect(checkDisplayName("مستخدم")).toBe("default");
  });

  it("flags a provider name that is keyboard noise rather than a name", () => {
    expect(checkDisplayName("فونق ف\u2018ف\u2018ف")).toBe("implausible");
    expect(checkDisplayName("â€کâ€ک")).toBe("implausible");
  });

  it("flags digits, symbols and strings too short to be a name", () => {
    expect(checkDisplayName("user123")).toBe("implausible");
    expect(checkDisplayName("a")).toBe("implausible");
    expect(checkDisplayName("x_x")).toBe("implausible");
    expect(checkDisplayName("---")).toBe("implausible");
  });
});

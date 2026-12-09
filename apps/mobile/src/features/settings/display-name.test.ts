import { resolveAccountName } from "./display-name";

describe("resolveAccountName", () => {
  test("prefers the name the person set in this app over the provider's", () => {
    expect(resolveAccountName("Provider Name", "سامي")).toBe("سامي");
  });

  test("falls back to the provider name when the profile row has none", () => {
    expect(resolveAccountName("Provider Name", undefined)).toBe("Provider Name");
    expect(resolveAccountName("Provider Name", "   ")).toBe("Provider Name");
    expect(resolveAccountName("Provider Name", "")).toBe("Provider Name");
  });

  test("returns null when neither source has a name", () => {
    expect(resolveAccountName(null, null)).toBeNull();
    expect(resolveAccountName(undefined, "")).toBeNull();
  });

  test("trims both sources", () => {
    expect(resolveAccountName("  Trimmed  ", null)).toBe("Trimmed");
    expect(resolveAccountName(null, "  Row  ")).toBe("Row");
    expect(resolveAccountName("  Provider  ", "  Row  ")).toBe("Row");
  });
});

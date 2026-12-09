import { resolveAccountName } from "./display-name";

describe("resolveAccountName", () => {
  test("prefers the account name the person set", () => {
    expect(resolveAccountName("سامي", "Old Name")).toBe("سامي");
  });

  test("falls back to the profile row when metadata has no name", () => {
    expect(resolveAccountName(undefined, "Row Name")).toBe("Row Name");
    expect(resolveAccountName("   ", "Row Name")).toBe("Row Name");
  });

  test("returns null when neither source has a name", () => {
    expect(resolveAccountName(null, null)).toBeNull();
    expect(resolveAccountName(undefined, "")).toBeNull();
  });

  test("trims both sources", () => {
    expect(resolveAccountName("  Trimmed  ", null)).toBe("Trimmed");
    expect(resolveAccountName(null, "  Row  ")).toBe("Row");
  });
});

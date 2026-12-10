import { admissionWhileChecking, stableUser } from "./session-stability";

describe("stableUser", () => {
  it("keeps the same person through a token refresh", () => {
    const before = { id: "user-1", email: "a@b.c" };
    // A refresh hands back an equal but newly parsed object.
    const afterRefresh = { id: "user-1", email: "a@b.c" };

    expect(stableUser(before, afterRefresh)).toBe(before);
  });

  it("takes the new person when the account changes", () => {
    const before = { id: "user-1" };
    const other = { id: "user-2" };

    expect(stableUser(before, other)).toBe(other);
  });

  it("handles a first sign-in and a sign-out", () => {
    const user = { id: "user-1" };

    expect(stableUser(null, user)).toBe(user);
    expect(stableUser(user, null)).toBeNull();
  });
});

describe("admissionWhileChecking", () => {
  it("keeps the last answer for the same person instead of blanking the screen", () => {
    const previous = { userId: "user-1", admitted: true };

    expect(admissionWhileChecking(previous, "user-1")).toBe(true);
  });

  it("carries nothing over to a different account, and nothing for nobody", () => {
    const previous = { userId: "user-1", admitted: true };

    expect(admissionWhileChecking(previous, "user-2")).toBeNull();
    expect(admissionWhileChecking(previous, null)).toBeNull();
    expect(admissionWhileChecking(null, "user-1")).toBeNull();
  });
});

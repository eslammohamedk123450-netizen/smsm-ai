import { buildInviteLink, INVITE_PUBLIC_ORIGIN, normalizeInviteCode } from "./invite-link";

describe("normalizeInviteCode", () => {
  it("keeps a well-formed code and upper-cases it", () => {
    expect(normalizeInviteCode("k7m2pqrs9x")).toBe("K7M2PQRS9X");
  });

  it("drops the punctuation a link or a message can carry", () => {
    expect(normalizeInviteCode("  K7M2-PQRS-9X ")).toBe("K7M2PQRS9X");
  });

  it("takes the first value when the router hands over an array", () => {
    expect(normalizeInviteCode(["K7M2PQRS9X", "other"])).toBe("K7M2PQRS9X");
  });

  it("refuses a code that is the wrong length", () => {
    expect(normalizeInviteCode("K7M2PQRS9")).toBeNull();
    expect(normalizeInviteCode("K7M2PQRS9XY")).toBeNull();
  });

  it("refuses characters the alphabet does not contain", () => {
    expect(normalizeInviteCode("K7M2PQRS0X")).toBeNull();
    expect(normalizeInviteCode("K7M2PQRSIX")).toBeNull();
  });

  it("refuses everything that is not a string", () => {
    expect(normalizeInviteCode(undefined)).toBeNull();
    expect(normalizeInviteCode(null)).toBeNull();
    expect(normalizeInviteCode(42)).toBeNull();
    expect(normalizeInviteCode("")).toBeNull();
  });
});

describe("buildInviteLink", () => {
  it("builds the public link when the page has no origin to offer", () => {
    expect(buildInviteLink("K7M2PQRS9X")).toBe(`${INVITE_PUBLIC_ORIGIN}/?invite=K7M2PQRS9X`);
  });

  it("uses the origin the person is standing on, without a double slash", () => {
    expect(buildInviteLink("K7M2PQRS9X", "https://solina.suly.cloud/")).toBe("https://solina.suly.cloud/?invite=K7M2PQRS9X");
  });

  it("falls back to the public origin when the origin is blank", () => {
    expect(buildInviteLink("K7M2PQRS9X", "   ")).toBe(`${INVITE_PUBLIC_ORIGIN}/?invite=K7M2PQRS9X`);
  });

  // The two things the old shape got wrong, kept as assertions so it cannot come back.
  it("never puts the code on the invite path", () => {
    expect(buildInviteLink("K7M2PQRS9X")).not.toContain("/invite?");
  });

  it("never puts the code on the parameter the Google round trip comes back on", () => {
    expect(buildInviteLink("K7M2PQRS9X")).not.toContain("code=");
  });
});
